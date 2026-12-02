import type {Checkout, Git, GitEntries} from './git'
import type {ChangedFile} from '@uz/contract/turns'

import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {writeCommit} from './commit-object'
import {takeOutGitlinks} from './gitlinks'

export const DEFAULT_EXCLUDES = [
  'node_modules/',
  '.venv/',
  'venv/',
  '__pycache__/',
  'dist/',
  'build/',
  'target/',
  '.next/',
  '.DS_Store',
]

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export interface VersionedFolder extends Checkout {
  store: string
}

export function storeExists(store: string) {
  return fs.existsSync(path.join(store, 'HEAD'))
}

async function makeStore(git: Git, store: string) {
  if (storeExists(store)) return

  fs.mkdirSync(store, {recursive: true, mode: 0o700})
  await git({store}, ['init', '--bare', '--quiet', '--template=', store])
  fs.mkdirSync(path.join(store, 'info'), {recursive: true})
  fs.writeFileSync(
    path.join(store, 'info', 'exclude'),
    `${DEFAULT_EXCLUDES.join('\n')}\n`
  )
}

function oneLine(output: string) {
  return output.trim()
}

/** A lock left by a Snapshot the app quit in refuses every later Snapshot. */
function removeLeftovers({index}: Checkout) {
  const folder = path.dirname(index)
  const prefix = `${path.basename(index)}.`

  for (const name of fs.readdirSync(folder)) {
    if (name.startsWith(prefix)) fs.rmSync(path.join(folder, name))
  }
}

/** Git lists a nested repository as its path and a slash, never its files. */
export async function ownRepositories(
  git: Git,
  store: string,
  checkout: Checkout
) {
  const untracked = await git({store, checkout}, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ])

  return untracked.split('\0').filter(entry => entry.endsWith('/'))
}

/**
 * What git leaves out of the folder, a folder as its path and a slash, a
 * nested repository's own ignores included.
 */
export async function ignoredPaths(
  git: Git,
  {store, ...checkout}: VersionedFolder
): Promise<string[]> {
  const [listed, repositories] = await Promise.all([
    git({store, checkout}, [
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
      '-z',
    ]),
    ownRepositories(git, store, checkout),
  ])

  const nested = await Promise.all(
    repositories.map(async repository => {
      const inside = await ignoredPaths(git, {
        store,
        folder: path.join(checkout.folder, repository),
        index: `${checkout.index}.${randomUUID()}`,
      })

      return inside.map(entry => `${repository}${entry}`)
    })
  )

  return [...listed.split('\0').filter(entry => entry !== ''), ...nested.flat()]
}

/** `git add` never drops a file already in the index. */
async function untrackIgnored(
  git: Git,
  store: string,
  checkout: Checkout,
  repository: string
) {
  const ignored = await git({store, checkout}, [
    'ls-files',
    '-z',
    '--cached',
    '--ignored',
    '--exclude-standard',
    '--',
    repository,
  ])

  // `git rm` with no pathspec fails.
  if (ignored === '') return

  await git(
    {store, checkout},
    [
      '--literal-pathspecs',
      'rm',
      '--cached',
      '-q',
      '--pathspec-from-file=-',
      '--pathspec-file-nul',
    ],
    ignored
  )
}

/**
 * Git stores a nested repository as an empty entry, so its files go into the
 * index once.
 */
async function stageWithOwnRepositories(
  git: Git,
  store: string,
  checkout: Checkout
) {
  for (const repository of await ownRepositories(git, store, checkout)) {
    const tree = await treeOf(git, store, {
      folder: path.join(checkout.folder, repository),
      index: `${checkout.index}.${randomUUID()}`,
    })

    await git({store, checkout}, ['read-tree', `--prefix=${repository}`, tree])
    await untrackIgnored(git, store, checkout, repository)
  }

  await git({store, checkout}, ['add', '--all', '--', '.'])
}

/**
 * `git add` refuses a nested repository with no commit, and stores one with a
 * commit as a gitlink, taken out again here (ADR 0030).
 */
async function stagedTree(git: Git, store: string, checkout: Checkout) {
  const target = {store, checkout}
  let added = false

  try {
    await git(target, ['add', '--all', '--', '.'])
    added = true
    const tree = oneLine(await git(target, ['write-tree']))

    if (!(await takeOutGitlinks(git, target, tree.length / 2))) return tree
  } catch {
    // A gitlink left in the index hides its repository from `ownRepositories`.
    if (added) fs.rmSync(checkout.index, {force: true})
  }

  await stageWithOwnRepositories(git, store, checkout)

  return oneLine(await git(target, ['write-tree']))
}

async function treeOf(git: Git, store: string, checkout: Checkout) {
  try {
    return await stagedTree(git, store, checkout)
  } finally {
    fs.rmSync(checkout.index, {force: true})
  }
}

interface Saved {
  ref: string
  message: string
  parent: string | null
}

/**
 * The tree a Snapshot of the folder would hold now, staged in its own index;
 * writes no commit or ref.
 */
export async function folderTree(
  git: Git,
  {store, ...checkout}: VersionedFolder
): Promise<string> {
  await makeStore(git, store)

  fs.mkdirSync(path.dirname(checkout.index), {recursive: true})
  removeLeftovers(checkout)

  return stagedTree(git, store, checkout)
}

/** Returns `parent` when nothing differs. */
export async function commitFolder(
  git: Git,
  versioned: VersionedFolder,
  {ref, message, parent}: Saved
): Promise<string> {
  const {store} = versioned

  const parentTree = parent
    ? git({store}, ['rev-parse', `${parent}^{tree}`]).then(oneLine)
    : null

  // Its failure waits for staging, so `git add` is never left running.
  void parentTree?.catch(() => undefined)
  const tree = await folderTree(git, versioned)

  if (parent && tree === (await parentTree)) return parent

  const commit = writeCommit(store, {tree, message})
  await git({store}, ['update-ref', ref, commit])

  return commit
}

/** Returns `parent` when nothing differs. */
export async function takeSnapshot(
  git: Git,
  versioned: VersionedFolder,
  {replyId, parent}: {replyId: string; parent: string | null}
) {
  return commitFolder(git, versioned, {
    ref: `refs/uz/replies/${replyId}`,
    message: `Reply ${replyId}`,
    parent,
  })
}

/** Returns `parent` when nothing differs. */
export async function takeUserEditSnapshot(
  git: Git,
  versioned: VersionedFolder,
  {promptId, parent}: {promptId: string; parent: string | null}
) {
  return commitFolder(git, versioned, {
    ref: `refs/uz/user-edits/${promptId}`,
    message: `User edit ${promptId}`,
    parent,
  })
}

function linkRef(workingCopyId: string) {
  return `refs/uz/links/${workingCopyId}`
}

/** A Linked folder as it was linked, which no Reply's Snapshot holds. */
export async function takeLinkSnapshot(
  git: Git,
  versioned: VersionedFolder,
  workingCopyId: string
) {
  return commitFolder(git, versioned, {
    ref: linkRef(workingCopyId),
    message: `Linked ${workingCopyId}`,
    parent: null,
  })
}

export async function dropLinkSnapshot(
  git: Git,
  store: string,
  workingCopyId: string
) {
  await git({store}, ['update-ref', '-d', linkRef(workingCopyId)])
}

/**
 * The files a Snapshot of `folder` would hold, counted up to one past `most`;
 * a nested repository's count as its own. Makes the store, which holds the
 * default excludes.
 */
export async function countFiles(
  {git, entries}: {git: Git; entries: GitEntries},
  store: string,
  checkout: Checkout,
  most: number
): Promise<number> {
  await makeStore(git, store)

  const listed = await entries(
    {store, checkout},
    ['ls-files', '--others', '--exclude-standard', '-z'],
    most
  )

  let count = 0

  for (const entry of listed) {
    if (count > most) break

    count += entry.endsWith('/')
      ? await countFiles(
          {git, entries},
          store,
          {
            folder: path.join(checkout.folder, entry),
            index: `${checkout.index}.${randomUUID()}`,
          },
          most - count
        )
      : 1
  }

  return count
}

/** Fills an empty Working copy with a Snapshot, leaving its index in step. */
export async function checkOut(
  git: Git,
  {store, ...checkout}: VersionedFolder,
  commit: string
) {
  const {index} = checkout
  fs.mkdirSync(path.dirname(index), {recursive: true})
  removeLeftovers(checkout)
  await git({store, checkout}, ['read-tree', commit])
  await git({store, checkout}, ['checkout-index', '--all'])
}

export interface SnapshotPair {
  turnId: string
  from: string | null
  to: string
}

/** A `T` is a file that became a link, or the reverse. */
function changeOf(status: string | undefined): ChangedFile['change'] | null {
  if (status === 'A') return 'created'

  if (status === 'M' || status === 'T') return 'edited'

  return status === 'D' ? 'deleted' : null
}

interface RawChange {
  path: string
  change: ChangedFile['change']
  blob: string
}

/**
 * In `diff-tree --stdin -z` output, the next pair's name line shares a field
 * with its first file's record.
 */
function parseDiffs(output: string): RawChange[][] {
  const perPair: RawChange[][] = []
  const fields = output.split('\0')

  for (let at = 0; at < fields.length; at += 2) {
    const lines = (fields[at] ?? '').split('\n')
    const record = lines.pop() ?? ''

    for (const _pair of lines) perPair.push([])

    const [, , blobBefore, blob, status] = record.split(' ')
    const change = changeOf(status)
    const filePath = fields[at + 1]

    if (blob && change && filePath && blob !== blobBefore) {
      perPair.at(-1)?.push({path: filePath, change, blob})
    }
  }

  return perPair
}

async function treesOf(git: Git, store: string, commits: string[]) {
  const output = await git(
    {store},
    ['cat-file', '--batch-check=%(objectname)'],
    commits.map(commit => `${commit}^{tree}\n`).join('')
  )

  const trees = output.split('\n')

  return new Map(commits.map((commit, at) => [commit, trees[at] ?? '']))
}

export async function anyHoldsFiles(
  git: Git,
  store: string,
  commits: string[]
) {
  if (commits.length === 0 || !storeExists(store)) return false

  const trees = await treesOf(git, store, commits)

  return [...trees.values()].some(tree => tree !== EMPTY_TREE)
}

async function sizesOf(git: Git, store: string, blobs: string[]) {
  if (blobs.length === 0) return new Map<string, number>()

  const output = await git(
    {store},
    ['cat-file', '--batch-check=%(objectsize)'],
    blobs.map(blob => `${blob}\n`).join('')
  )

  const sizes = output.split('\n')

  return new Map(blobs.map((blob, at) => [blob, Number(sizes[at])]))
}

export async function changedFiles(
  git: Git,
  store: string,
  pairs: SnapshotPair[]
): Promise<Map<string, ChangedFile[]>> {
  if (pairs.length === 0) return new Map()

  const commits = [
    ...new Set(pairs.flatMap(({from, to}) => (from ? [from, to] : [to]))),
  ]

  const trees = await treesOf(git, store, commits)

  const diffs = parseDiffs(
    await git(
      {store},
      ['diff-tree', '-r', '--no-renames', '--raw', '-z', '--stdin'],
      pairs
        .map(({from, to}) => {
          const before = from ? trees.get(from) : EMPTY_TREE

          return `${before} ${trees.get(to)}\n`
        })
        .join('')
    )
  )

  const sizes = await sizesOf(git, store, [
    ...new Set(
      diffs.flatMap(diff =>
        diff.flatMap(({change, blob}) => (change === 'deleted' ? [] : [blob]))
      )
    ),
  ])

  return new Map(
    pairs.flatMap(({turnId}, at) => {
      const files = (diffs[at] ?? []).map(({path: filePath, change, blob}) => ({
        path: filePath,
        change,
        size: change === 'deleted' ? null : (sizes.get(blob) ?? null),
      }))

      return files.length > 0 ? [[turnId, files] as const] : []
    })
  )
}
