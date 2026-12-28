import type {Context, Target} from './release-context.ts'
import type {KeptRelease} from './release-kept.ts'
import type {SignedManifest} from '@uz/contract/manifest'

import {BUNDLE_ASSET} from '@uz/app-bundle'
import {signBytes, signManifest} from '@uz/app-bundle/signature'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import {listedBundle, pinnedReports} from '../shell/scripts/bundle'
import {BITWARDEN_ITEMS, fromBitwarden} from './relay-bitwarden.ts'
import {step, stop} from './relay-run.ts'
import {sameHashes} from './release-context.ts'
import {fixedBy} from './release-fixed.ts'
import {nextManifest, readManifest} from './release-manifest.ts'

const RUN_APPEARS_WITHIN_MS = 60_000

const RunsSchema = z.array(
  z.object({databaseId: z.int(), displayTitle: z.string()})
)

export async function smoke(
  context: Context,
  {tag, commit, assets}: KeptRelease
) {
  const id = randomUUID()

  await context.gh([
    'workflow',
    'run',
    'smoke.yml',
    '--ref',
    'main',
    '-f',
    `tag=${tag}`,
    '-f',
    `commit=${commit}`,
    '-f',
    `hashes=${JSON.stringify(assets)}`,
    '-f',
    `id=${id}`,
  ])

  const until = Date.now() + RUN_APPEARS_WITHIN_MS

  while (Date.now() < until) {
    const runs = RunsSchema.parse(
      JSON.parse(
        await context.gh([
          'run',
          'list',
          '--workflow',
          'smoke.yml',
          '--limit',
          '20',
          '--json',
          'databaseId,displayTitle',
        ])
      )
    )

    const found = runs.find(({displayTitle}) => displayTitle.includes(id))

    if (found) {
      context.show([
        'gh',
        'run',
        'watch',
        String(found.databaseId),
        '--exit-status',
      ])

      return
    }

    await Bun.sleep(2000)
  }

  stop(['The smoke run never appeared on GitHub.'])
}

function notesOf(context: Context, target: Target) {
  return target.kind === 'bundle'
    ? `Unimatrix Zero ${target.version}. The app updates to it by itself.`
    : `Installers for shell ${context.config.generation}. The app itself is in the \`v*\` releases.`
}

function checkCovers(
  context: Context,
  text: string,
  {assets, tag}: KeptRelease,
  target: Target
) {
  const signed = readManifest(text, context.config.publicKey)

  if (!signed) {
    stop(['The key in Bitwarden isn’t the one the shells trust.'])
  }

  const listed =
    target.kind === 'shell'
      ? signed.shell.files
      : Object.fromEntries(
          signed.bundles
            .filter(({version}) => version === target.version)
            .map(({sha256}) => [BUNDLE_ASSET, sha256])
        )

  if (!sameHashes(listed, assets)) {
    stop([`The manifest doesn’t list the files of ${tag} that were tested.`])
  }
}

export async function signedManifest(
  context: Context,
  record: KeptRelease,
  target: Target,
  current: SignedManifest | null
) {
  if (!sameHashes(context.kept.hashes(record.tag), record.assets)) {
    stop([`The kept build of ${record.tag} changed since it was tested.`])
  }

  const range =
    record.baseline === null
      ? null
      : await context.repo.git(
          'rev-list',
          `${record.baseline}..${record.commit}`
        )

  const fixed =
    target.kind === 'bundle' && range !== null
      ? await fixedBy(
          context.config.root,
          new Set(range.split('\n')),
          target.version
        )
      : []

  const key = await fromBitwarden(BITWARDEN_ITEMS.releaseKey)
  const file = path.join(context.kept.assetsFolder(record.tag), BUNDLE_ASSET)

  const manifest = nextManifest({
    current,
    bundle:
      target.kind === 'bundle'
        ? listedBundle({
            info: {
              version: target.version,
              commit: record.commit,
              minShell: context.config.minShell,
            },
            file,
            signature: signBytes(fs.readFileSync(file), key),
          })
        : null,
    shell:
      target.kind === 'shell'
        ? {
            generation: context.config.generation,
            tag: record.tag,
            files: record.assets,
          }
        : (current?.shell ?? {
            generation: context.config.generation,
            tag: `shell-${context.config.generation}`,
            files: {},
          }),
    fixed,
    reports: pinnedReports(),
    now: new Date(),
  })

  const text = signManifest(z.record(z.string(), z.json()).parse(manifest), key)
  checkCovers(context, text, record, target)

  return {text, sequence: manifest.sequence}
}

export async function uploadDraft(
  context: Context,
  {tag, commit, assets}: KeptRelease,
  target: Target
) {
  step('Uploading the draft')
  await context.gh(
    [
      'release',
      'create',
      tag,
      ...Object.keys(assets).map(name =>
        path.join(context.kept.assetsFolder(tag), name)
      ),
      '--draft',
      '--target',
      commit,
      '--title',
      tag,
      '--notes-file',
      '-',
    ],
    notesOf(context, target)
  )
}

export async function publish(
  context: Context,
  {tag}: KeptRelease,
  target: Target
) {
  step(`Publishing ${tag}`)
  await context.gh([
    'release',
    'edit',
    tag,
    '--draft=false',
    target.kind === 'shell' ? '--latest=false' : '--latest',
  ])
}

export async function requireRemoteTag(
  context: Context,
  {tag, commit}: KeptRelease
) {
  const found = await context.repo.remoteTag(tag)

  if (found !== commit) {
    stop([
      `${tag} on GitHub points at ${found ?? 'nothing'}, not ${commit}. Its manifest wasn’t published.`,
    ])
  }
}

export async function finish(
  context: Context,
  record: KeptRelease,
  {text, sequence}: {text: string; sequence: number}
) {
  step('Publishing the manifest')
  await context.repo.pushManifest(text, record.tag)
  context.kept.write({...record, status: 'out', sequence})
  console.log(`\n${record.tag} is out.`)
}
