import type {Context, ReleaseConfig, Target} from './release-context.ts'
import type {KeptRelease} from './release-kept.ts'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {z} from 'zod'

import {step, stop} from './relay-run.ts'
import {build} from './release-build.ts'
import {releaseContext, sameHashes} from './release-context.ts'
import {hashesIn} from './release-kept.ts'
import {currentManifest} from './release-manifest.ts'
import {discard, isDraft, preflight} from './release-preflight.ts'
import {
  finish,
  publish,
  requireRemoteTag,
  signedManifest,
  smoke,
  uploadDraft,
} from './release-publish.ts'

export const ReleaseRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('bundle'),
    version: z.string(),
    firstRelease: z.boolean(),
  }),
  z.strictObject({kind: z.literal('shell')}),
  z.strictObject({kind: z.literal('resume'), tag: z.string()}),
])

export type ReleaseRequest = z.infer<typeof ReleaseRequestSchema>

function targetOf(tag: string): Target {
  return tag.startsWith('v')
    ? {kind: 'bundle', version: tag.slice(1)}
    : {kind: 'shell'}
}

function resumable({kept}: Context, tag: string) {
  const record = kept.read(tag)

  if (!record) stop([`This machine keeps no build of ${tag}.`])

  if (record.status === 'out') stop([`${tag} is already out.`])

  if (record.status === 'unpushed') {
    stop([
      `This machine never pushed ${tag}, so it may not have passed the smoke test. Nothing was signed. Remove the tag from GitHub if it’s there, then run the release again.`,
    ])
  }

  return record
}

async function resume(context: Context, tag: string) {
  const record = resumable(context, tag)

  const target = targetOf(tag)

  step(`Checking what GitHub has of ${tag}`)
  await requireRemoteTag(context, record)
  context.kept.write({...record, status: 'confirmed'})
  // The manifest lists the vendor programs of the commit checked out.
  await context.repo.requireUnchanged(record.commit)

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-resume-'))
  await context.gh(['release', 'download', tag, '--dir', folder])

  const published = hashesIn(folder)

  fs.rmSync(folder, {recursive: true})

  if (!sameHashes(published, record.assets)) {
    stop([
      `The files of ${tag} on GitHub aren’t the ones built here. Nothing was signed: find out who changed them.`,
    ])
  }

  const draft = await isDraft(context, tag)
  const fetched = await currentManifest(context)
  const current = fetched?.manifest ?? null

  if (current === null && record.baseline !== null) {
    stop([
      `The manifest at ${context.config.manifestUrl} is gone. Fix the site first.`,
    ])
  }

  const listed =
    target.kind === 'shell'
      ? current?.shell.tag === tag &&
        Object.keys(current.shell.files).length > 0
      : current?.bundles.some(({version}) => version === target.version)

  if (current && listed) {
    context.kept.write({
      ...record,
      status: 'out',
      sequence: current.sequence,
    })
    console.log(`The manifest already lists ${tag}.`)

    return
  }

  step('Signing the manifest')
  const manifest = await signedManifest(context, record, target, current)

  if (draft) await publish(context, record, target)

  await finish(context, record, manifest)
}

export async function release(request: ReleaseRequest, config: ReleaseConfig) {
  const context = releaseContext(config)

  if (request.kind === 'resume') {
    await resume(context, request.tag)

    return
  }

  const target: Target = request

  const tag =
    target.kind === 'bundle'
      ? `v${target.version}`
      : `shell-${config.generation}`

  const {commit, baseline, fetched} = await preflight(
    context,
    tag,
    target,
    request.kind === 'bundle' && request.firstRelease
  )

  let phase: 'unpushed' | 'pushing' | 'confirmed' = 'unpushed'

  process.on('exit', code => {
    switch (phase) {
      case 'unpushed':
        discard(context, tag)
        break

      case 'pushing':
        if (code !== 0) {
          console.error(
            `${tag} may be on GitHub. Run the release again: it either clears ${tag} or says how to finish it.`
          )
        }

        break

      case 'confirmed':
        if (code !== 0) {
          console.error(`Finish it: bun run release --resume ${tag}`)
        }

        break
    }
  })

  const started: KeptRelease = {
    tag,
    commit,
    baseline,
    assets: {},
    status: 'unpushed',
  }

  context.kept.write(started)

  const tested = await build(context, tag, target, fetched)
  await context.repo.requireUnchanged(commit)

  const record = {...started, assets: context.kept.hashes(tag)}

  context.kept.write(record)
  await context.repo.git('tag', '--no-sign', tag, commit)

  step('Running the live tests')
  context.show(context.config.commands.liveTests(tested))

  await uploadDraft(context, record, target)

  step('Smoke-testing the draft on all four targets')
  await smoke(context, record)

  step('Signing the manifest')
  // The manifest lists the vendor programs of the commit checked out.
  await context.repo.requireUnchanged(commit)

  const manifest = await signedManifest(
    context,
    record,
    target,
    fetched?.manifest ?? null
  )

  step(`Pushing ${tag}`)
  phase = 'pushing'
  context.kept.write({...record, status: 'pushing'})
  await context.repo.git('push', '--quiet', 'origin', `refs/tags/${tag}`)
  await requireRemoteTag(context, record)
  phase = 'confirmed'
  context.kept.write({...record, status: 'confirmed'})
  await publish(context, record, target)
  await finish(context, record, manifest)
}
