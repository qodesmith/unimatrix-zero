import type {Context, ReleaseConfig, Target} from './release-context.ts'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {z} from 'zod'

import {step, stop} from './relay-run.ts'
import {build} from './release-build.ts'
import {releaseContext, sameHashes} from './release-context.ts'
import {sha256Of} from './release-kept.ts'
import {currentManifest} from './release-manifest.ts'
import {discard, preflight} from './release-preflight.ts'
import {
  finish,
  publish,
  requireRemoteTag,
  signedManifest,
  smoke,
  uploadDraft,
} from './release-publish.ts'

export type ReleaseRequest =
  | {kind: 'bundle'; version: string; firstRelease: boolean}
  | {kind: 'shell'}
  | {kind: 'resume'; tag: string}

const ReleaseViewSchema = z.object({isDraft: z.boolean()})

function targetOf(tag: string): Target {
  return tag.startsWith('v')
    ? {kind: 'bundle', version: tag.slice(1)}
    : {kind: 'shell'}
}

async function resume(context: Context, tag: string) {
  const record = context.kept.read(tag)

  if (!record) stop([`This machine keeps no build of ${tag}.`])

  if (record.done) stop([`${tag} is already out.`])

  const target = targetOf(tag)

  step(`Checking what GitHub has of ${tag}`)
  await requireRemoteTag(context, record)
  // The manifest lists the vendor programs of the commit checked out.
  await context.repo.requireUnchanged(record.commit)

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-resume-'))
  await context.gh(['release', 'download', tag, '--dir', folder])

  const published = Object.fromEntries(
    fs
      .readdirSync(folder)
      .map(name => [name, sha256Of(path.join(folder, name))])
  )

  fs.rmSync(folder, {recursive: true})

  if (!sameHashes(published, record.assets)) {
    stop([
      `The files of ${tag} on GitHub aren’t the ones built here. Nothing was signed: find out who changed them.`,
    ])
  }

  const {isDraft} = ReleaseViewSchema.parse(
    JSON.parse(await context.gh(['release', 'view', tag, '--json', 'isDraft']))
  )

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

  if (listed) {
    context.kept.write({...record, done: true})
    console.log(`The manifest already lists ${tag}.`)

    return
  }

  step('Signing the manifest')
  const manifest = await signedManifest(context, record, target, current)

  if (isDraft) await publish(context, record, target)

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

  let abortable = true

  process.on('exit', () => {
    if (abortable) discard(context, tag)
  })

  context.kept.write({tag, commit, baseline, assets: {}, done: false})

  const tested = await build(context, tag, target, fetched)
  await context.repo.requireUnchanged(commit)

  const record = {
    tag,
    commit,
    baseline,
    assets: context.kept.hashes(tag),
    done: false,
  }

  context.kept.write(record)
  await context.repo.git('tag', tag, commit)

  step('Running the live tests')
  context.show(context.config.commands.liveTests(tested))

  step('Uploading the draft')
  await uploadDraft(context, record, target)

  step('Smoke-testing the draft on all four targets')
  await smoke(context, record)

  step('Signing the manifest')

  const manifest = await signedManifest(
    context,
    record,
    target,
    fetched?.manifest ?? null
  )

  step(`Pushing ${tag}`)
  abortable = false
  await context.repo.git('push', '--quiet', 'origin', `refs/tags/${tag}`)
  await requireRemoteTag(context, record)
  await publish(context, record, target)
  await finish(context, record, manifest)
}
