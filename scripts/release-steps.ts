import type {KeptRelease} from './release-kept.ts'
import type {SignedManifest} from '@uz/contract/manifest'

import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {z} from 'zod'

import {listedBundle, pinnedReports} from '../shell/scripts/bundle'
import {
  BUILT_IN_BUNDLE,
  BUNDLE_INFO,
  MANIFEST_FILE,
} from '../shell/src/modules/bundle-files/main'
import {
  publicKeyOf,
  signBytes,
  signManifest,
  verifyBytes,
} from '../shell/src/modules/signature/main'
import {BITWARDEN_ITEMS, fromBitwarden, unlocked} from './relay-bitwarden.ts'
import {run, step, stop} from './relay-run.ts'
import {fixedBy} from './release-fixed.ts'
import {releaseGit} from './release-git.ts'
import {keptReleases, sha256Of} from './release-kept.ts'
import {
  compareReleases,
  fetchManifest,
  newestBundle,
  nextManifest,
  readManifest,
} from './release-manifest.ts'

const BUNDLE_ASSET = 'unimatrix-zero.asar'
const INSTALLER = /\.(?:dmg|exe|AppImage)$/
const INSTALLERS = 5
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const RUN_APPEARS_WITHIN_MS = 60_000

export interface ReleaseConfig {
  root: string
  /** Where this machine keeps every release's build output and source maps. */
  kept: string
  manifestUrl: string
  publicKey: string
  generation: number
  minShell: number
  installersFolder: string
  commands: {
    buildBundle: (version: string, out: string, maps: string) => string[]
    prepareInstallers: string[][]
    buildInstallers: (builtIn: string) => string[]
    liveTests: (bundle: string) => string[]
  }
}

export type ReleaseRequest =
  | {kind: 'bundle'; version: string; firstRelease: boolean}
  | {kind: 'shell'}
  | {kind: 'resume'; tag: string}

type Target = {kind: 'bundle'; version: string} | {kind: 'shell'}

const RunsSchema = z.array(
  z.object({databaseId: z.int(), displayTitle: z.string()})
)

const ReleaseViewSchema = z.object({isDraft: z.boolean()})

function targetOf(tag: string): Target {
  return tag.startsWith('v')
    ? {kind: 'bundle', version: tag.slice(1)}
    : {kind: 'shell'}
}

function sameHashes(a: Record<string, string>, b: Record<string, string>) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([name, hash]) => b[name] === hash)
  )
}

export async function release(request: ReleaseRequest, config: ReleaseConfig) {
  const {root, publicKey, generation, minShell, commands} = config
  const repo = releaseGit(root)
  const kept = keptReleases(config.kept)

  async function gh(args: string[], input?: string) {
    return run(['gh', ...args], {
      cwd: root,
      quiet: true,
      ...(input !== undefined && {input}),
    })
  }

  /** Straight to the terminal, so a pager and progress lines work. */
  function show(command: string[]) {
    const shown = Bun.spawnSync(command, {
      cwd: root,
      stdio: ['inherit', 'inherit', 'inherit'],
    })

    if (!shown.success) stop([`${command.join(' ')} failed.`])
  }

  function discard(tag: string) {
    for (const command of [
      ['gh', 'release', 'delete', tag, '--yes'],
      ['git', 'tag', '--delete', tag],
    ]) {
      Bun.spawnSync(command, {cwd: root})
    }

    kept.remove(tag)
  }

  async function cleanUpUnfinished() {
    for (const {tag} of kept.unfinished()) {
      if ((await repo.remoteTag(tag)) !== null) {
        stop([
          `${tag} is public, but its manifest isn’t. Finish it first: bun run release --resume ${tag}`,
        ])
      }

      console.log(`Clearing ${tag}, which an earlier run left unfinished.`)
      discard(tag)
    }
  }

  async function review(baseline: string | null, commit: string) {
    step('Review what this release holds')

    if (baseline === null) {
      show(['git', '--paginate', 'log', '--oneline', commit])
      show(['git', '--paginate', 'diff', '--stat', EMPTY_TREE, commit])
      show(['git', '--paginate', 'show', `${commit}:bun.lock`])

      const typed = prompt(`Type the commit id to release ${commit}:`)?.trim()

      if (typed !== commit)
        stop(['That isn’t the commit id. Nothing was released.'])

      return
    }

    if (!repo.isAncestor(baseline, commit)) {
      stop([
        `The last bundle’s commit ${baseline} isn’t in this history, so there is nothing to compare with.`,
      ])
    }

    show(['git', '--paginate', 'log', '--oneline', `${baseline}..${commit}`])
    show(['git', '--paginate', 'diff', baseline, commit])

    if (prompt('Release these changes? Type yes:')?.trim() !== 'yes') {
      stop(['Nothing was released.'])
    }
  }

  function checkBundle(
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

    if (minShell > current.shell.generation) {
      stop([
        `This bundle needs shell ${minShell}, and shell ${current.shell.generation} is the newest. Release the shell first: bun run release shell`,
      ])
    }
  }

  function checkShell(current: SignedManifest | null) {
    if (!current) {
      return stop([
        'A shell carries the newest published bundle, and there is none yet. Release a bundle first.',
      ])
    }

    const {generation: newest, files} = current.shell
    const shipped = Object.keys(files).length > 0

    if (generation < newest || (shipped && generation === newest)) {
      stop([
        `Shell ${newest} is already out. Raise the major version in shell/package.json first.`,
      ])
    }
  }

  async function preflight(tag: string, target: Target, firstRelease: boolean) {
    step('Checking this checkout')
    await cleanUpUnfinished()
    const commit = await repo.git('rev-parse', 'HEAD')
    await repo.requireUnchanged(commit)
    await repo.git('fetch', '--quiet', 'origin', 'main')

    if (!repo.isAncestor(commit, 'FETCH_HEAD')) {
      stop([`${commit} isn’t on origin/main. Only merged code is released.`])
    }

    await run(['bun', 'install', '--frozen-lockfile'], {cwd: root, quiet: true})
    await repo.requireUnchanged(commit)

    if (repo.hasLocalTag(tag) || (await repo.remoteTag(tag)) !== null) {
      stop([`${tag} already exists, and a version is never reused.`])
    }

    step('Checking the manifest')
    const current = await fetchManifest(config.manifestUrl, publicKey)

    if (current === null && (await repo.pagesHasManifest())) {
      stop([
        `The site’s branch holds a manifest, but ${config.manifestUrl} answers 404. Fix the site first.`,
      ])
    }

    if (target.kind === 'bundle') {
      checkBundle(target.version, firstRelease, current)
    } else {
      checkShell(current)
    }

    const baseline = (current && newestBundle(current.bundles)?.commit) ?? null
    await review(baseline, commit)

    // Asked for now, so a mistyped password can't waste a finished smoke. The
    // key itself is read only after it (ADR 0016).
    await unlocked()
    await repo.requireUnchanged(commit)

    return {commit, baseline, current}
  }

  /** The newest published bundle this shell runs, checked against the manifest. */
  async function publishedBuiltIn(current: SignedManifest) {
    const bundle = newestBundle(
      current.bundles.filter(listed => listed.minShell <= generation)
    )

    if (!bundle)
      return stop([`No published bundle runs on shell ${generation}.`])

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-built-in-'))
    const file = path.join(folder, BUILT_IN_BUNDLE)

    await gh([
      'release',
      'download',
      `v${bundle.version}`,
      '--pattern',
      BUNDLE_ASSET,
      '--output',
      file,
    ])

    if (
      sha256Of(file) !== bundle.sha256 ||
      !verifyBytes(
        fs.readFileSync(file),
        bundle.signature,
        publicKeyOf(publicKey)
      )
    ) {
      stop([
        `The published ${bundle.version} isn’t the bundle the manifest lists. Nothing was released: find out who changed it.`,
      ])
    }

    const {version, commit, minShell: needs} = bundle
    fs.writeFileSync(`${file}.sig`, `${bundle.signature}\n`)
    fs.writeFileSync(
      path.join(folder, BUNDLE_INFO),
      `${JSON.stringify({version, commit, minShell: needs})}\n`
    )

    const published = await (await fetch(config.manifestUrl)).text()

    if (!readManifest(published, publicKey)) {
      stop(['The manifest changed while this ran, and no longer checks.'])
    }

    fs.writeFileSync(path.join(folder, MANIFEST_FILE), published)

    return folder
  }

  async function buildInstallers(tag: string, builtIn: string) {
    for (const command of commands.prepareInstallers) show(command)

    fs.rmSync(config.installersFolder, {recursive: true, force: true})
    show(commands.buildInstallers(builtIn))

    const built = fs
      .readdirSync(config.installersFolder)
      .filter(name => INSTALLER.test(name))

    if (built.length !== INSTALLERS) {
      stop([`Expected ${INSTALLERS} installers, got ${built.join(', ')}.`])
    }

    for (const name of built) {
      fs.copyFileSync(
        path.join(config.installersFolder, name),
        path.join(kept.assetsFolder(tag), name)
      )
    }
  }

  /** Returns the bundle the live tests run. */
  async function build(
    tag: string,
    target: Target,
    current: SignedManifest | null
  ) {
    step(`Building ${tag}`)

    if (target.kind === 'bundle') {
      const file = path.join(kept.assetsFolder(tag), BUNDLE_ASSET)
      show(commands.buildBundle(target.version, file, kept.sourceMaps(tag)))

      return file
    }

    if (!current) return stop(['A shell needs a published bundle.'])

    const builtIn = await publishedBuiltIn(current)
    await buildInstallers(tag, builtIn)

    return path.join(builtIn, BUILT_IN_BUNDLE)
  }

  async function smoke({tag, commit, assets}: KeptRelease) {
    const id = randomUUID()

    await gh([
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
          await gh([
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
        show(['gh', 'run', 'watch', String(found.databaseId), '--exit-status'])

        return
      }

      await Bun.sleep(2000)
    }

    stop(['The smoke run never appeared on GitHub.'])
  }

  function notesOf(target: Target) {
    return target.kind === 'bundle'
      ? `Unimatrix Zero ${target.version}. The app updates to it by itself.`
      : `Installers for shell ${generation}. The app itself is in the \`v*\` releases.`
  }

  async function signedManifest(
    record: KeptRelease,
    target: Target,
    current: SignedManifest | null
  ) {
    if (!sameHashes(kept.hashes(record.tag), record.assets)) {
      stop([`The kept build of ${record.tag} changed since it was tested.`])
    }

    const range =
      record.baseline === null
        ? null
        : await repo.git('rev-list', `${record.baseline}..${record.commit}`)

    const fixed =
      target.kind === 'bundle' && range !== null
        ? await fixedBy(root, new Set(range.split('\n')), target.version)
        : []

    const key = await fromBitwarden(BITWARDEN_ITEMS.releaseKey)
    const file = path.join(kept.assetsFolder(record.tag), BUNDLE_ASSET)

    const manifest = nextManifest({
      current,
      bundle:
        target.kind === 'bundle'
          ? listedBundle({
              info: {version: target.version, commit: record.commit, minShell},
              file,
              signature: signBytes(fs.readFileSync(file), key),
            })
          : null,
      shell:
        target.kind === 'shell'
          ? {generation, tag: record.tag, files: record.assets}
          : (current?.shell ?? {
              generation,
              tag: `shell-${generation}`,
              files: {},
            }),
      fixed,
      reports: pinnedReports(),
      now: new Date(),
    })

    const text = signManifest(
      z.record(z.string(), z.json()).parse(manifest),
      key
    )
    checkCovers(text, record, target)

    return text
  }

  function checkCovers(
    text: string,
    {assets, tag}: KeptRelease,
    target: Target
  ) {
    const signed = readManifest(text, publicKey)

    if (!signed) {
      return stop(['The key in Bitwarden isn’t the one the shells trust.'])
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

  async function publish({tag}: KeptRelease, target: Target) {
    step(`Publishing ${tag}`)
    await gh([
      'release',
      'edit',
      tag,
      '--draft=false',
      target.kind === 'shell' ? '--latest=false' : '--latest',
    ])
  }

  async function requireRemoteTag({tag, commit}: KeptRelease) {
    const found = await repo.remoteTag(tag)

    if (found !== commit) {
      stop([
        `${tag} on GitHub points at ${found ?? 'nothing'}, not ${commit}. Its manifest wasn’t published.`,
      ])
    }
  }

  async function finish(record: KeptRelease, manifest: string) {
    step('Publishing the manifest')
    await repo.pushManifest(manifest, record.tag)
    kept.write({...record, done: true})
    console.log(`\n${record.tag} is out.`)
  }

  async function resume(tag: string) {
    const record = kept.read(tag)

    if (!record) return stop([`This machine keeps no build of ${tag}.`])

    if (record.done) return stop([`${tag} is already out.`])

    const target = targetOf(tag)

    step(`Checking what GitHub has of ${tag}`)
    await requireRemoteTag(record)

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-resume-'))
    await gh(['release', 'download', tag, '--dir', folder])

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
      JSON.parse(await gh(['release', 'view', tag, '--json', 'isDraft']))
    )

    const current = await fetchManifest(config.manifestUrl, publicKey)

    if (current === null && record.baseline !== null) {
      stop([
        `The manifest at ${config.manifestUrl} is gone. Fix the site first.`,
      ])
    }

    const listed =
      target.kind === 'shell'
        ? current?.shell.tag === tag &&
          Object.keys(current.shell.files).length > 0
        : current?.bundles.some(({version}) => version === target.version)

    if (listed) {
      kept.write({...record, done: true})
      console.log(`The manifest already lists ${tag}.`)

      return
    }

    step('Signing the manifest')
    const manifest = await signedManifest(record, target, current)

    if (isDraft) await publish(record, target)

    await finish(record, manifest)
  }

  if (request.kind === 'resume') {
    await resume(request.tag)

    return
  }

  const target: Target = request
  const tag =
    target.kind === 'bundle' ? `v${target.version}` : `shell-${generation}`

  const {commit, baseline, current} = await preflight(
    tag,
    target,
    request.kind === 'bundle' && request.firstRelease
  )

  let abortable = true

  process.on('exit', () => {
    if (abortable) discard(tag)
  })

  kept.write({tag, commit, baseline, assets: {}, done: false})

  const tested = await build(tag, target, current)
  await repo.requireUnchanged(commit)

  const record = {tag, commit, baseline, assets: kept.hashes(tag), done: false}
  kept.write(record)
  await repo.git('tag', tag, commit)

  step('Running the live tests')
  show(commands.liveTests(tested))

  step('Uploading the draft')
  await gh(
    [
      'release',
      'create',
      tag,
      ...Object.keys(record.assets).map(name =>
        path.join(kept.assetsFolder(tag), name)
      ),
      '--draft',
      '--target',
      commit,
      '--title',
      tag,
      '--notes-file',
      '-',
    ],
    notesOf(target)
  )

  step('Smoke-testing the draft on all four targets')
  await smoke(record)

  step('Signing the manifest')
  const manifest = await signedManifest(record, target, current)

  step(`Pushing ${tag}`)
  abortable = false
  await repo.git('push', '--quiet', 'origin', `refs/tags/${tag}`)
  await requireRemoteTag(record)
  await publish(record, target)
  await finish(record, manifest)
}
