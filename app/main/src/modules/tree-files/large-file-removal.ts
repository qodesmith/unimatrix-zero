import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {TurnIds} from './snapshot-refs'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'

import {largeFileIn, largeFilesAmong, largeFilesOf} from './large-files'
import {NO_TURNS, inTurns, namedCommits, snapshotRefs} from './snapshot-refs'

const {workingCopies} = schema

const HASH = /^[\da-f]{64}$/u

interface Deps {
  db: Database
  git: Git
}

/** By hash; never a copy still being written, which has no hash for a name. */
function keptLargeFiles(store: string) {
  const folder = largeFilesOf(store)

  return fs.existsSync(folder)
    ? fs.readdirSync(folder).filter(name => HASH.test(name))
    : []
}

/** The large files these commits reach, by hash. */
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

/** The Working copies that go with these Replies. */
function copiesOf(db: Database, treeId: string, {replyIds}: TurnIds) {
  return new Set(
    db
      .select({id: workingCopies.id, headReplyId: workingCopies.headReplyId})
      .from(workingCopies)
      .where(eq(workingCopies.treeId, treeId))
      .all()
      .flatMap(({id, headReplyId}) =>
        replyIds.has(headReplyId ?? '') ? [id] : []
      )
  )
}

/**
 * Git doesn't count a Working copy's index as reachable. Each index is named
 * by its Working copy's id.
 */
async function largeFilesIndexed(
  git: Git,
  store: string,
  except: ReadonlySet<string>
) {
  const indexes = path.join(store, 'uz-indexes')
  const names = fs.existsSync(indexes) ? fs.readdirSync(indexes) : []
  const blobs: string[] = []

  for (const name of names.filter(id => !except.has(id))) {
    const staged = await git(
      {store, checkout: {folder: store, index: path.join(indexes, name)}},
      ['ls-files', '--stage', '-z']
    )

    for (const entry of staged.split('\0')) {
      const [, blob] = entry.split(' ')

      if (blob) blobs.push(blob)
    }
  }

  return largeFilesAmong(git, store, blobs)
}

/** What a ref, a row or a Working copy's index outside these Turns points to. */
async function largeFilesKept(
  {db, git}: Deps,
  {treeId, store}: {treeId: string; store: string},
  except: TurnIds
) {
  const refs = await snapshotRefs(git, store, [])

  const commits = [
    ...refs.flatMap(({ref, commit}) => (inTurns(except, ref) ? [] : [commit])),
    ...namedCommits(db, treeId, except),
  ]

  return new Set([
    ...(await largeFilesReached(git, store, commits)),
    ...(await largeFilesIndexed(git, store, copiesOf(db, treeId, except))),
  ])
}

/** Each by its path, once; none while the folder holds none. */
export async function ownLargeFiles(
  deps: Deps,
  tree: {treeId: string; store: string},
  turns: TurnIds
) {
  if (keptLargeFiles(tree.store).length === 0) return []

  const own = await snapshotRefs(deps.git, tree.store, ['refs/uz/'])

  const reached = await largeFilesReached(
    deps.git,
    tree.store,
    own.flatMap(({ref, commit}) => (inTurns(turns, ref) ? [commit] : []))
  )

  if (reached.size === 0) return []

  const kept = await largeFilesKept(deps, tree, turns)

  return [...reached].flatMap(hash =>
    kept.has(hash) ? [] : [largeFileIn(tree.store, hash)]
  )
}

/** The app keeps each copy read-only, and Windows won't delete one. */
export async function removeUnusedLargeFiles(
  deps: Deps,
  treeId: string,
  store: string
) {
  const kept = keptLargeFiles(store)

  if (kept.length === 0) return

  const used = await largeFilesKept(deps, {treeId, store}, NO_TURNS)

  for (const hash of kept.filter(name => !used.has(name))) {
    const file = largeFileIn(store, hash)

    if (process.platform === 'win32') {
      await fs.promises.chmod(file, 0o600).catch(() => undefined)
    }

    await fs.promises.rm(file, {force: true})
  }
}
