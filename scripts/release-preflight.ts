import type {Context, Target} from './release-context.ts'
import type {KeptRelease} from './release-kept.ts'
import type {SignedManifest} from '@uz/contract/manifest'

import {createInterface} from 'node:readline'
import {z} from 'zod'

import {unlocked} from './relay-bitwarden.ts'
import {run, step, stop} from './relay-run.ts'
import {
  compareReleases,
  currentManifest,
  newestBundle,
} from './release-manifest.ts'

const ReleaseViewSchema = z.object({isDraft: z.boolean()})

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

async function ask(question: string) {
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  const answer = await new Promise<string>(resolve => {
    terminal.on('close', () => resolve(''))
    // Readline keeps Ctrl+C to itself.
    terminal.on('SIGINT', () => process.exit(130))
    terminal.question(question, resolve)
  })

  terminal.close()

  return answer.trim()
}

/** Synchronous, so it can run as the process exits. */
export function discard({config, kept}: Context, tag: string) {
  const {success, stderr} = Bun.spawnSync(
    ['gh', 'release', 'delete', tag, '--yes'],
    {cwd: config.root}
  )

  if (!success && !stderr.toString().includes('release not found')) {
    console.error(
      `Couldn’t delete the draft of ${tag}. The next run tries again.\n${stderr.toString()}`
    )

    return false
  }

  Bun.spawnSync(['git', 'tag', '--delete', tag], {cwd: config.root})
  kept.remove(tag)

  return true
}

export async function isDraft(context: Context, tag: string) {
  const view = await context.gh(['release', 'view', tag, '--json', 'isDraft'])

  return ReleaseViewSchema.parse(JSON.parse(view)).isDraft
}

/** Unlike `isDraft`, has an answer for a release that isn’t there. */
function visibility({config}: Context, tag: string) {
  const {success, stdout, stderr} = Bun.spawnSync(
    ['gh', 'release', 'view', tag, '--json', 'isDraft'],
    {cwd: config.root}
  )

  if (success) {
    return ReleaseViewSchema.parse(JSON.parse(stdout.toString())).isDraft
      ? 'draft'
      : 'public'
  }

  if (!stderr.toString().includes('release not found')) {
    stop([`gh release view ${tag} --json isDraft failed.`, stderr.toString()])
  }

  return 'missing'
}

/** Stops unless a release whose tag isn’t on GitHub can be cleared. */
function isClearable(
  context: Context,
  {tag, status}: KeptRelease,
  wanted: string
) {
  if (status === 'unpushed') return true

  const seen = visibility(context, tag)

  // GitHub can show a public release as a draft once its tag is deleted.
  if (seen === 'public' || (seen === 'draft' && status === 'confirmed')) {
    stop([
      `${tag} was pushed, but its tag is gone from GitHub and its manifest isn’t published. Push the tag back with git push origin refs/tags/${tag}, then finish it: bun run release --resume ${tag}`,
    ])
  }

  if (status === 'confirmed' && tag === wanted) {
    stop([
      `${tag} was on GitHub and is gone, and a version is never reused. Release a newer version instead.`,
    ])
  }

  return status !== 'confirmed'
}

async function cleanUpUnfinished(context: Context, wanted: string) {
  for (const record of context.kept.unfinished()) {
    const {tag, commit, status} = record
    const remote = await context.repo.remoteTag(tag)
    const tagged = remote !== null

    if (tagged && status === 'unpushed') {
      stop([
        `${tag} is on GitHub, but this machine never pushed it. Remove the tag there, then run again.`,
      ])
    }

    if (tagged && remote !== commit) {
      stop([
        `${tag} on GitHub points at ${remote}, not the ${commit} built here, so someone else pushed it. Remove the tag there, then run again.`,
      ])
    }

    if (tagged) {
      stop([
        `${tag} is public, but its manifest isn’t. Finish it first: bun run release --resume ${tag}`,
      ])
    }

    if (!isClearable(context, record, wanted)) continue

    console.log(`Clearing ${tag}, which an earlier run left unfinished.`)

    if (!discard(context, tag)) stop(['Nothing was released.'])
  }
}

async function review(
  context: Context,
  baseline: string | null,
  commit: string
) {
  step('Review what this release holds')

  if (baseline === null) {
    context.page(['git', '--paginate', 'log', '--oneline', commit])
    context.page(['git', '--paginate', 'diff', '--stat', EMPTY_TREE, commit])
    context.page(['git', '--paginate', 'show', `${commit}:bun.lock`])

    const typed = await ask(`Type the commit id to release ${commit}: `)

    if (typed !== commit)
      stop(['That isn’t the commit id. Nothing was released.'])

    return
  }

  if (!context.repo.isAncestor(baseline, commit)) {
    stop([
      `The last bundle’s commit ${baseline} isn’t in this history, so there is nothing to compare with.`,
    ])
  }

  context.page([
    'git',
    '--paginate',
    'log',
    '--oneline',
    `${baseline}..${commit}`,
  ])
  // A pushed `-diff` attribute or a NUL byte would hide a file’s lines.
  context.page(['git', '--paginate', 'diff', '--text', baseline, commit])

  if ((await ask('Release these changes? Type yes: ')) !== 'yes') {
    stop(['Nothing was released.'])
  }
}

function checkBundle(
  context: Context,
  version: string,
  firstRelease: boolean,
  current: SignedManifest | null
) {
  if (firstRelease !== (current === null)) {
    stop([
      current === null
        ? 'There is no manifest yet. If this is the first release, add --first-release.'
        : 'The manifest exists, so this isn’t the first release. Leave out --first-release.',
    ])
  }

  if (!current) return

  const newest = newestBundle(current.bundles)

  if (newest && compareReleases(version, newest.version) <= 0) {
    stop([`${version} isn’t newer than ${newest.version}.`])
  }

  if (context.config.minShell > current.shell.generation) {
    stop([
      `This bundle needs shell ${context.config.minShell}, and shell ${current.shell.generation} is the newest. Release the shell first: bun run release shell`,
    ])
  }
}

function checkShell(context: Context, current: SignedManifest | null) {
  if (!current) {
    stop([
      'A shell carries the newest published bundle, and there is none yet. Release a bundle first.',
    ])
  }

  const {generation: newest, files} = current.shell
  const shipped = Object.keys(files).length > 0

  if (
    context.config.generation < newest ||
    (shipped && context.config.generation === newest)
  ) {
    stop([
      `Shell ${newest} is already out. Raise the major version in shell/package.json first.`,
    ])
  }
}

export async function preflight(
  context: Context,
  tag: string,
  target: Target,
  firstRelease: boolean
) {
  step('Checking this checkout')
  await cleanUpUnfinished(context, tag)
  const commit = await context.repo.git('rev-parse', 'HEAD')
  await context.repo.requireUnchanged(commit)
  await context.repo.git('fetch', '--quiet', 'origin', 'main')

  if (!context.repo.isAncestor(commit, 'FETCH_HEAD')) {
    stop([`${commit} isn’t on origin/main. Only merged code is released.`])
  }

  await run(['bun', 'install', '--frozen-lockfile'], {
    cwd: context.config.root,
    quiet: true,
  })
  await context.repo.requireUnchanged(commit)

  if (
    context.repo.hasLocalTag(tag) ||
    (await context.repo.remoteTag(tag)) !== null
  ) {
    stop([`${tag} already exists, and a version is never reused.`])
  }

  step('Checking the manifest')

  const fetched = await currentManifest(context)
  const current = fetched?.manifest ?? null

  if (target.kind === 'bundle') {
    checkBundle(context, target.version, firstRelease, current)
  } else {
    checkShell(context, current)
  }

  const baseline = (current && newestBundle(current.bundles)?.commit) ?? null
  await review(context, baseline, commit)

  // Asked for now, so a mistyped password can't waste a finished smoke. The
  // key itself is read only after it (ADR 0016).
  await unlocked()
  await context.repo.requireUnchanged(commit)

  return {commit, baseline, fetched}
}
