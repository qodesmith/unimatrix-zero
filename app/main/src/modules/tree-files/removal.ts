import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {TurnIds} from './snapshot-refs'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'

import {GitMissingError, errorOf} from './failures'
import {
  branchFoldersOf,
  folderOf,
  indexIn,
  indexedWorkingCopies,
  namesIn,
  storeOfTree,
  storesFolderOf,
  treesFolderOf,
  workingCopiesFolderOf,
} from './folder'
import {ownLargeFiles, removeUnusedLargeFiles} from './large-file-removal'
import {largeFilesOf} from './large-files'
import {
  INDEX_REFS,
  NO_TURNS,
  REPLY_REFS,
  USER_EDIT_REFS,
  inTurns,
  namedCommits,
  snapshotRefs,
} from './snapshot-refs'
import {storeExists} from './store'

const {prompts, replies, trees, workingCopies} = schema

const TREE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u

const OWED_GC = 'uz-gc-owed'

/** A gc keeps unreachable objects younger than this. */
const PRUNE_WINDOW_MS = 60 * 60_000

type Queue = <T>(treeId: string, work: () => Promise<T>) => Promise<T>

interface RemovalDeps {
  db: Database
  userData: string
  git: Git
  queue: Queue
  report: (error: Error) => void
  /** The Trees a Restore has staged a store for and not yet put in place. */
  staging: ReadonlySet<string>
}

export function treeFoldersOf(userData: string, treeId: string) {
  const {first, others} = branchFoldersOf(userData, treeId)
  const store = storeOfTree(userData, treeId)

  return {first, others, store, largeFiles: largeFilesOf(store)}
}

/** The Working copies these Replies last ran in; never a Linked folder. */
export function workingCopiesOf(
  db: Database,
  userData: string,
  treeId: string,
  {replyIds}: Pick<TurnIds, 'replyIds'>
) {
  return db
    .select()
    .from(workingCopies)
    .where(eq(workingCopies.treeId, treeId))
    .all()
    .filter(row => !row.linked && replyIds.has(row.headReplyId ?? ''))
    .map(row => folderOf(userData, row))
}

/** Git writes objects read-only, and Windows won't delete a read-only file. */
export async function removeAll(folder: string) {
  if (process.platform === 'win32' && fs.existsSync(folder)) {
    const entries = await fs.promises.readdir(folder, {
      recursive: true,
      withFileTypes: true,
    })

    await Promise.all(
      entries
        .filter(entry => entry.isFile())
        .map(async entry =>
          fs.promises.chmod(path.join(entry.parentPath, entry.name), 0o600)
        )
    )
  }

  await fs.promises.rm(folder, {recursive: true, force: true})
}

/**
 * Call from inside the Tree's queue. Never a Linked folder: the app refuses to
 * link one inside its own.
 */
export async function removeTreeFolders(userData: string, treeId: string) {
  const {first, others, store, largeFiles} = treeFoldersOf(userData, treeId)

  for (const folder of [first, others, store, largeFiles]) {
    await removeAll(folder)
  }
}

function liveTurns(db: Database, treeId: string): TurnIds {
  function ids(table: typeof prompts | typeof replies) {
    return new Set(
      db
        .select({id: table.id})
        .from(table)
        .where(eq(table.treeId, treeId))
        .all()
        .map(({id}) => id)
    )
  }

  return {promptIds: ids(prompts), replyIds: ids(replies)}
}

async function deleteRefs(git: Git, store: string, refs: string[]) {
  if (refs.length === 0) return

  await git(
    {store},
    ['update-ref', '--stdin'],
    refs.map(ref => `delete ${ref}\n`).join('')
  )
}

/**
 * Git doesn't count a Working copy's index as reachable, so a gc could drop
 * blobs only it names: a ref to each index's tree keeps them.
 */
async function collectGarbage(git: Git, store: string) {
  try {
    for (const [at, id] of indexedWorkingCopies(store).entries()) {
      const tree = await git(
        {store, checkout: {folder: store, index: indexIn(store, id)}},
        ['write-tree', '--missing-ok']
      )

      await git({store}, ['update-ref', `${INDEX_REFS}${at}`, tree.trim()])
    }

    await git({store}, [
      'gc',
      '--quiet',
      `--prune=${PRUNE_WINDOW_MS / 1000}.seconds.ago`,
    ])
  } finally {
    const kept = await snapshotRefs(git, store, [INDEX_REFS])
    await deleteRefs(
      git,
      store,
      kept.map(({ref}) => ref)
    )
  }
}

/**
 * When the store last dropped refs, while a gc still owes it the objects they
 * held: it outlives a quit, so the next launch can finish.
 */
function owedSince(store: string) {
  try {
    return Number(fs.readFileSync(path.join(store, OWED_GC), 'utf8'))
  } catch {
    return null
  }
}

async function unlessGitMissing<T>(work: () => Promise<T>, otherwise: T) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof GitMissingError) return otherwise

    throw error
  }
}

/** A Tree's store is collected at most this often; deletions wait for it. */
const GC_INTERVAL_MS = 10 * 60_000

export function createRemoval({
  db,
  userData,
  git,
  queue,
  report,
  staging,
}: RemovalDeps) {
  const collectedAt = new Map<string, number>()
  const waiting = new Set<string>()
  const followUps = new Map<string, NodeJS.Timeout>()

  function collectQueued(treeId: string) {
    queue(treeId, async () =>
      unlessGitMissing(async () => collect(treeId), undefined)
    ).catch(caught => report(errorOf(caught)))
  }

  /** A gc keeps the newest objects of refs just dropped: a later one frees them. */
  async function collect(treeId: string) {
    const startedAt = Date.now()
    collectedAt.set(treeId, startedAt)
    const store = storeOfTree(userData, treeId)

    if (!storeExists(store)) return

    const owed = owedSince(store)
    await collectGarbage(git, store)

    if (owed === null) return

    clearTimeout(followUps.get(treeId))
    followUps.delete(treeId)

    if (owed <= startedAt - PRUNE_WINDOW_MS) {
      fs.rmSync(path.join(store, OWED_GC), {force: true})

      return
    }

    followUps.set(
      treeId,
      setTimeout(
        () => {
          followUps.delete(treeId)
          collectQueued(treeId)
        },
        owed + PRUNE_WINDOW_MS - Date.now()
      ).unref()
    )
  }

  async function collectSoon(treeId: string) {
    const since = Date.now() - (collectedAt.get(treeId) ?? -GC_INTERVAL_MS)

    if (since >= GC_INTERVAL_MS) {
      await collect(treeId)

      return
    }

    if (waiting.has(treeId)) return

    waiting.add(treeId)
    setTimeout(() => {
      waiting.delete(treeId)
      collectQueued(treeId)
    }, GC_INTERVAL_MS - since).unref()
  }

  async function dropGoneSnapshots(treeId: string) {
    const store = storeOfTree(userData, treeId)

    if (!storeExists(store)) return

    const refs = await snapshotRefs(git, store, [REPLY_REFS, USER_EDIT_REFS])
    const live = liveTurns(db, treeId)

    const named = namedCommits(db, treeId, NO_TURNS)

    const gone = refs.filter(
      ({ref, commit}) => !inTurns(live, ref) && !named.has(commit)
    )

    // A gc that fails, as on a full disk, still frees the large files.
    try {
      if (gone.length > 0) {
        await deleteRefs(
          git,
          store,
          gone.map(({ref}) => ref)
        )
        fs.writeFileSync(path.join(store, OWED_GC), String(Date.now()))
        await collectSoon(treeId)
      } else if (!followUps.has(treeId) && owedSince(store) !== null) {
        await collectSoon(treeId)
      }
    } finally {
      await removeUnusedLargeFiles({db, git}, {treeId, store})
    }
  }

  return {
    async removeTree(treeId: string) {
      await queue(treeId, async () => removeTreeFolders(userData, treeId))
    },

    /**
     * Deletes the refs of Snapshots whose Reply or Prompt is gone, unless a
     * row still names their commit, then frees what nothing reaches, large
     * files too. A store still owed a gc gets it even when no ref is gone: an
     * earlier run can quit before its last gc.
     */
    async dropGoneSnapshots(treeId: string) {
      await queue(treeId, async () =>
        unlessGitMissing(async () => dropGoneSnapshots(treeId), undefined)
      )
    },

    /** What only these Turns' Snapshots and User edits hold, as packed. */
    async historyBytesOf(treeId: string, turns: TurnIds) {
      const store = storeOfTree(userData, treeId)

      if (!storeExists(store)) return 0

      return unlessGitMissing(async () => {
        const refs = await snapshotRefs(git, store, ['refs/uz/'])
        const own = refs.filter(({ref}) => inTurns(turns, ref))

        if (own.length === 0) return 0

        const kept = [
          ...refs.filter(({ref}) => !inTurns(turns, ref)).map(r => r.commit),
          ...namedCommits(db, treeId, turns),
        ]

        const revisions = [
          ...own.map(({commit}) => commit),
          ...kept.map(commit => `^${commit}`),
        ]

        const bytes = await git(
          {store},
          [
            'rev-list',
            '--objects',
            '--disk-usage',
            '--ignore-missing',
            '--stdin',
          ],
          `${revisions.join('\n')}\n`
        )

        return Number(bytes.trim()) || 0
      }, 0)
    },

    /**
     * The large files only these Turns and the Working copies they head point
     * to.
     */
    async ownLargeFilesOf(treeId: string, turns: TurnIds) {
      const store = storeOfTree(userData, treeId)

      if (!storeExists(store)) return []

      return unlessGitMissing(
        async () => ownLargeFiles({db, git}, {treeId, store}, turns),
        []
      )
    },

    /** Read before the rows: a new Tree's row comes before its folders. */
    async removeFoldersWithoutTree() {
      const found = [
        ...namesIn(treesFolderOf(userData)).map(name => ({
          treeId: name,
          folder: path.join(treesFolderOf(userData), name),
        })),
        ...namesIn(workingCopiesFolderOf(userData)).map(name => ({
          treeId: name,
          folder: path.join(workingCopiesFolderOf(userData), name),
        })),
        ...namesIn(storesFolderOf(userData))
          .filter(name => !staging.has(name.replace(/\.restoring$/u, '')))
          .map(name => ({
            treeId: name.replace(/\.(?:git|large-files|restoring)$/u, ''),
            folder: path.join(storesFolderOf(userData), name),
          })),
      ]

      const live = new Set(
        db
          .select({id: trees.id})
          .from(trees)
          .all()
          .map(({id}) => id)
      )

      await Promise.all(
        found.flatMap(({treeId, folder}) =>
          TREE_ID.test(treeId) && !live.has(treeId)
            ? [queue(treeId, async () => removeAll(folder))]
            : []
        )
      )
    },
  }
}
