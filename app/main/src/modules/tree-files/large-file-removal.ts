import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {SnapshotRef, TurnIds} from './snapshot-refs'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'

import {indexIn, indexedWorkingCopies, namesIn} from './folder'
import {largeFileIn, largeFilesAmong, largeFilesOf} from './large-files'
import {
  INDEX_REFS,
  NO_TURNS,
  inTurns,
  namedCommits,
  snapshotRefs,
} from './snapshot-refs'

const {workingCopies} = schema

const HASH = /^[\da-f]{64}$/u

interface Deps {
  db: Database
  git: Git
}

interface TreeStore {
  treeId: string
  store: string
}

/** By hash; never a copy still being written, which has no hash for a name. */
function storedLargeFiles(store: string) {
  return namesIn(largeFilesOf(store)).filter(name => HASH.test(name))
}

/** By hash. */
async function largeFilesReached(git: Git, store: string, commits: string[]) {
  if (commits.length === 0) return new Set<string>()

  const listed = await git(
    {store},
    ['rev-list', '--objects', '--ignore-missing', '--stdin'],
    `${commits.join('\n')}\n`
  )

  return largeFilesAmong(
    git,
    store,
    listed.split('\n').flatMap(line => line.split(' ', 1))
  )
}

function workingCopiesHeadedBy(
  db: Database,
  treeId: string,
  {replyIds}: TurnIds
) {
  return db
    .select({
      id: workingCopies.id,
      headReplyId: workingCopies.headReplyId,
      linkSnapshot: workingCopies.linkSnapshot,
      handEdits: workingCopies.handEdits,
    })
    .from(workingCopies)
    .where(eq(workingCopies.treeId, treeId))
    .all()
    .filter(({headReplyId}) => replyIds.has(headReplyId ?? ''))
}

/** Git doesn't count a Working copy's index as reachable. */
async function largeFilesIndexed(
  git: Git,
  store: string,
  exceptWorkingCopies: ReadonlySet<string>
) {
  const blobs: string[] = []
  const ids = indexedWorkingCopies(store)

  for (const id of ids.filter(name => !exceptWorkingCopies.has(name))) {
    const staged = await git(
      {store, checkout: {folder: store, index: indexIn(store, id)}},
      ['ls-files', '--stage', '-z']
    )

    for (const entry of staged.split('\0')) {
      const [, blob] = entry.split(' ')

      if (blob) blobs.push(blob)
    }
  }

  return largeFilesAmong(git, store, blobs)
}

async function largeFilesInUseOutside(
  except: TurnIds,
  refs: SnapshotRef[],
  {db, git}: Deps,
  {treeId, store}: TreeStore
) {
  // A running gc's index refs would bring back the indexes `except` leaves out.
  const commits = [
    ...refs.flatMap(({ref, commit}) =>
      inTurns(except, ref) || ref.startsWith(INDEX_REFS) ? [] : [commit]
    ),
    ...namedCommits(db, treeId, except),
  ]

  return new Set([
    ...(await largeFilesReached(git, store, commits)),
    ...(await largeFilesIndexed(
      git,
      store,
      new Set(workingCopiesHeadedBy(db, treeId, except).map(({id}) => id))
    )),
  ])
}

/** Each by its path, once. */
export async function ownLargeFiles(
  deps: Deps,
  tree: TreeStore,
  turns: TurnIds
) {
  if (storedLargeFiles(tree.store).length === 0) return []

  const refs = await snapshotRefs(deps.git, tree.store, [])

  const reached = await largeFilesReached(deps.git, tree.store, [
    ...refs.flatMap(({ref, commit}) => (inTurns(turns, ref) ? [commit] : [])),
    ...workingCopiesHeadedBy(deps.db, tree.treeId, turns)
      .flatMap(({linkSnapshot, handEdits}) => [linkSnapshot, handEdits])
      .filter(commit => commit !== null),
  ])

  if (reached.size === 0) return []

  const kept = await largeFilesInUseOutside(turns, refs, deps, tree)

  return [...reached].flatMap(hash =>
    kept.has(hash) ? [] : [largeFileIn(tree.store, hash)]
  )
}

export async function removeUnusedLargeFiles(deps: Deps, tree: TreeStore) {
  const stored = storedLargeFiles(tree.store)

  if (stored.length === 0) return

  const used = await largeFilesInUseOutside(
    NO_TURNS,
    await snapshotRefs(deps.git, tree.store, []),
    deps,
    tree
  )

  for (const hash of stored.filter(name => !used.has(name))) {
    const file = largeFileIn(tree.store, hash)

    // The app keeps each copy read-only, and Windows won't delete one.
    if (process.platform === 'win32') {
      await fs.promises.chmod(file, 0o600).catch(() => undefined)
    }

    await fs.promises.rm(file, {force: true})
  }
}
