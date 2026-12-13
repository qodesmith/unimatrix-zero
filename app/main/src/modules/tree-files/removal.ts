import type {Database} from '#modules/database/main'
import type {Git} from './git'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'

import {GitMissingError, errorOf} from './failures'
import {
  branchFoldersOf,
  folderOf,
  storeOfTree,
  storesFolderOf,
  treesFolderOf,
  workingCopiesFolderOf,
} from './folder'
import {largeFilesOf} from './large-files'
import {storeExists} from './store'

const {prompts, replies, trees, workingCopies} = schema

const TREE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u

const REPLY_REFS = 'refs/uz/replies/'
const USER_EDIT_REFS = 'refs/uz/user-edits/'
const INDEX_REFS = 'refs/uz/indexes/'

/** A gc keeps unreachable objects younger than this. */
const PRUNE_WINDOW_MS = 60 * 60_000

type Queue = <T>(treeId: string, work: () => Promise<T>) => Promise<T>

interface RemovalDeps {
  db: Database
  userData: string
  git: Git
  queue: Queue
  report: (error: Error) => void
}

export interface TurnIds {
  promptIds: ReadonlySet<string>
  replyIds: ReadonlySet<string>
}

interface SnapshotRef {
  commit: string
  ref: string
}

export function treeFoldersOf(userData: string, treeId: string) {
  const {first, others} = branchFoldersOf(userData, treeId)
  const store = storeOfTree(userData, treeId)

  return {first, others, store, largeFiles: largeFilesOf(store)}
}

/** The Working copies the Branch's Replies last ran in; never a Linked folder. */
export function branchWorkingCopies(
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
async function removeAll(folder: string) {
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

function namesIn(folder: string) {
  return fs.existsSync(folder) ? fs.readdirSync(folder) : []
}

async function snapshotRefs(
  git: Git,
  store: string,
  prefixes: string[]
): Promise<SnapshotRef[]> {
  const listed = await git({store}, [
    'for-each-ref',
    '--format=%(objectname) %(refname)',
    ...prefixes,
  ])

  return listed
    .split('\n')
    .filter(line => line !== '')
    .map(line => {
      const [commit = '', ref = ''] = line.split(' ')

      return {commit, ref}
    })
}

function inBranch({promptIds, replyIds}: TurnIds, ref: string) {
  if (ref.startsWith(REPLY_REFS)) {
    return replyIds.has(ref.slice(REPLY_REFS.length))
  }

  return (
    ref.startsWith(USER_EDIT_REFS) &&
    promptIds.has(ref.slice(USER_EDIT_REFS.length))
  )
}

/**
 * A Reply can count its changes from another's Snapshot, and a Working copy
 * keeps the folder it left: those commits stay while their row does.
 */
function namedCommits(db: Database, treeId: string, except: TurnIds) {
  const fromReplies = db
    .select({
      id: replies.id,
      snapshotCommit: replies.snapshotCommit,
      filesFrom: replies.filesFrom,
    })
    .from(replies)
    .where(eq(replies.treeId, treeId))
    .all()
    .filter(({id}) => !except.replyIds.has(id))
    .flatMap(({snapshotCommit, filesFrom}) => [snapshotCommit, filesFrom])

  const fromCopies = db
    .select({
      headReplyId: workingCopies.headReplyId,
      linkSnapshot: workingCopies.linkSnapshot,
      handEdits: workingCopies.handEdits,
    })
    .from(workingCopies)
    .where(eq(workingCopies.treeId, treeId))
    .all()
    .filter(({headReplyId}) => !except.replyIds.has(headReplyId ?? ''))
    .flatMap(({linkSnapshot, handEdits}) => [linkSnapshot, handEdits])

  return new Set(
    [...fromReplies, ...fromCopies].filter(commit => commit !== null)
  )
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
  const indexes = path.join(store, 'uz-indexes')

  try {
    for (const [at, name] of namesIn(indexes).entries()) {
      const tree = await git(
        {store, checkout: {folder: store, index: path.join(indexes, name)}},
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
 * Git keeps the unreachable objects a gc spared in a cruft pack, beside its
 * `.mtimes`.
 */
async function hasUncollected(git: Git, store: string) {
  const counted = await git({store}, ['count-objects', '-v'])
  const loose = Number(/^count: (?<loose>\d+)$/mu.exec(counted)?.groups?.loose)

  return (
    loose > 0 ||
    namesIn(path.join(store, 'objects', 'pack')).some(name =>
      name.endsWith('.mtimes')
    )
  )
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

export function createRemoval({db, userData, git, queue, report}: RemovalDeps) {
  const collectedAt = new Map<string, number>()
  const waiting = new Set<string>()
  const refsDropped = new Set<string>()
  const followUps = new Map<string, NodeJS.Timeout>()

  function collectQueued(treeId: string) {
    queue(treeId, async () =>
      unlessGitMissing(async () => collect(treeId), undefined)
    ).catch(caught => report(errorOf(caught)))
  }

  /** The gc after dropped refs keeps their newest objects: one more frees them. */
  async function collect(treeId: string) {
    collectedAt.set(treeId, Date.now())
    const followUp = refsDropped.delete(treeId)
    const store = storeOfTree(userData, treeId)

    if (!storeExists(store)) return

    await collectGarbage(git, store)

    if (!followUp) return

    clearTimeout(followUps.get(treeId))
    followUps.set(
      treeId,
      setTimeout(() => {
        followUps.delete(treeId)
        collectQueued(treeId)
      }, PRUNE_WINDOW_MS).unref()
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

  async function dropGoneSnapshots(treeId: string, collectLoose: boolean) {
    const store = storeOfTree(userData, treeId)

    if (!storeExists(store)) return

    const refs = await snapshotRefs(git, store, [REPLY_REFS, USER_EDIT_REFS])
    const live = liveTurns(db, treeId)

    const named = namedCommits(db, treeId, {
      promptIds: new Set(),
      replyIds: new Set(),
    })

    const gone = refs.filter(
      ({ref, commit}) => !inBranch(live, ref) && !named.has(commit)
    )

    if (gone.length > 0) {
      await deleteRefs(
        git,
        store,
        gone.map(({ref}) => ref)
      )
      refsDropped.add(treeId)
      await collectSoon(treeId)
    } else if (collectLoose && (await hasUncollected(git, store))) {
      await collectSoon(treeId)
    }
  }

  return {
    /** Never a Linked folder: the app refuses to link one inside its own. */
    async removeTree(treeId: string) {
      const {first, others, store, largeFiles} = treeFoldersOf(userData, treeId)

      await queue(treeId, async () => {
        for (const folder of [first, others, store, largeFiles]) {
          await removeAll(folder)
        }
      })
    },

    /**
     * Deletes the refs of Snapshots whose Reply or Prompt is gone, unless a
     * row still names their commit, then frees what nothing reaches. With
     * `collectLoose`, a store a gc hasn't finished with is collected even
     * when no ref is gone: an earlier run can quit before its last gc.
     */
    async dropGoneSnapshots(treeId: string, {collectLoose = false} = {}) {
      await queue(treeId, async () =>
        unlessGitMissing(
          async () => dropGoneSnapshots(treeId, collectLoose),
          undefined
        )
      )
    },

    /** What only the Branch's Snapshots and User edits hold, as packed. */
    async branchHistoryBytes(treeId: string, branch: TurnIds) {
      const store = storeOfTree(userData, treeId)

      if (!storeExists(store)) return 0

      return unlessGitMissing(async () => {
        const refs = await snapshotRefs(git, store, ['refs/uz/'])
        const own = refs.filter(({ref}) => inBranch(branch, ref))

        if (own.length === 0) return 0

        const kept = [
          ...refs.filter(({ref}) => !inBranch(branch, ref)).map(r => r.commit),
          ...namedCommits(db, treeId, branch),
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
        ...namesIn(storesFolderOf(userData)).map(name => ({
          treeId: name.replace(/\.(?:git|large-files)$/u, ''),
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
