import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'
import type {Git} from './git'
import type {WorkingCopyRow, Writer} from './working-copies'
import type {Command} from '@uz/contract/commands'

import {schema} from '#modules/database/main'
import {and, desc, eq, isNotNull, ne} from 'drizzle-orm'
import {randomUUIDv7} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {GitMissingError, errorOf} from './failures'
import {folderOf, indexIn, removeWorkingCopy, storeOfTree} from './folder'
import {createGit, createGitEntries} from './git'
import {snapshotToFill} from './snapshot-rows'
import {
  anyHoldsFiles,
  checkOut,
  countFiles,
  dropLinkSnapshot,
  takeLinkSnapshot,
} from './store'
import {holding} from './working-copies'

const {trees, replies, workingCopies} = schema

/** Past this, after excludes, a folder is too large to snapshot each Reply. */
export const MOST_LINKED_FILES = 50_000

const NOT_A_FOLDER = 'That isn’t a folder Unimatrix Zero can open.'

const APP_FOLDER =
  'That folder holds Unimatrix Zero’s own files. Pick a folder of your own.'

const TAKEN = 'Another Tree already works in that folder. Pick another folder.'

const ALREADY = 'This Tree already works in a folder.'

const WRITING =
  'The AI is writing a Reply in this Tree. Try again once it finishes.'

const NOT_MOVED =
  'The Tree’s files couldn’t be put in that folder, so the Tree still works where it did. Try again, or pick another folder.'

const LEFT_BEHIND =
  'The Tree’s files couldn’t be put in that folder, and some of them may still be in it. Try again with another empty folder, then move what’s left in this one into it.'

const NOT_COPIED =
  'Unimatrix Zero couldn’t keep a copy of that folder’s files. Try again, or pick another folder.'

const TOO_MANY = `That folder has more than ${MOST_LINKED_FILES.toLocaleString('en-US')} files, too many for Unimatrix Zero to keep a copy of each Reply’s files. Pick a smaller folder, such as the folder of one project.`

/** Rebuilt by macOS in every folder it shows; each folder keeps its own. */
const MAC_FOLDER_FILE = '.DS_Store'

/** A new repository's, which a folder holding no files may have. */
const USERS_GIT = '.git'

type WorkInFolderRequest = Omit<
  Extract<Command, {type: 'tree.work-in-folder'}>,
  'type'
>

type LinkRequest = WorkInFolderRequest & {folder: string}

export interface LinkingDeps {
  db: Database
  userData: string
  desktop: Pick<Desktop, 'pickFolder'>
  /** The app's `git`; throws while it isn't in place. */
  program: () => string
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  report: (error: Error) => void
}

function realFolder(folder: string) {
  try {
    const real = fs.realpathSync.native(folder)
    fs.opendirSync(real).closeSync()

    return real
  } catch {
    // Gone, a file, or not ours to read: refused below either way.
  }

  throw new Error(NOT_A_FOLDER)
}

function isAtOrUnder(folder: string, other: string) {
  const relative = path.relative(folder, other)

  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  )
}

function overlaps(one: string, other: string) {
  return isAtOrUnder(one, other) || isAtOrUnder(other, one)
}

function holdsNothingOrGone(folder: string) {
  return (
    !fs.existsSync(folder) ||
    fs.readdirSync(folder).every(name => name === MAC_FOLDER_FILE)
  )
}

/**
 * The entries of a folder that can take the Thread's files, each the
 * folder's own; null when it holds files, or a `.git` the Thread's do too.
 */
function ownEntriesOf(folder: string, threadFolder: string | null) {
  const entries = fs.readdirSync(folder)

  const own = entries.every(
    name =>
      name === MAC_FOLDER_FILE ||
      (name === USERS_GIT &&
        !(threadFolder && fs.existsSync(path.join(threadFolder, name))))
  )

  return own ? new Set([MAC_FOLDER_FILE, ...entries]) : null
}

function refuseBusy(db: Writer, treeId: string) {
  const tree = db
    .select({linkedFolder: trees.linkedFolder})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()

  if (!tree) throw new Error('That Tree no longer exists.')

  if (tree.linkedFolder !== null) throw new Error(ALREADY)

  const writing = db
    .select({id: replies.id})
    .from(replies)
    .where(and(eq(replies.treeId, treeId), eq(replies.status, 'streaming')))
    .get()

  if (writing) throw new Error(WRITING)
}

function refuseTaken(db: Writer, treeId: string, folder: string) {
  const linked = db
    .select({folder: trees.linkedFolder})
    .from(trees)
    .where(and(ne(trees.id, treeId), isNotNull(trees.linkedFolder)))
    .all()

  if (linked.some(other => other.folder && overlaps(other.folder, folder))) {
    throw new Error(TAKEN)
  }
}

function newestReply(db: Database, treeId: string) {
  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(eq(replies.treeId, treeId))
      .orderBy(desc(replies.createdAt), desc(replies.id))
      .limit(1)
      .get()?.id ?? null
  )
}

/**
 * One entry at a time, so a failure part way leaves each whole somewhere.
 * `kept` stays where it is.
 */
async function moveInto(
  from: string,
  to: string,
  kept: ReadonlySet<string> = new Set([MAC_FOLDER_FILE])
) {
  if (!fs.existsSync(from)) return

  for (const name of fs.readdirSync(from)) {
    if (kept.has(name)) continue

    const source = path.join(from, name)
    const target = path.join(to, name)

    try {
      fs.renameSync(source, target)
    } catch (error) {
      if (
        !(error instanceof Error && 'code' in error && error.code === 'EXDEV')
      )
        throw error

      await fs.promises.cp(source, target, {
        recursive: true,
        verbatimSymlinks: true,
      })
      await fs.promises.rm(source, {recursive: true, force: true})
    }
  }
}

/**
 * "Work in a folder…": a Tree with no files takes any folder, snapshotted as
 * it is; a Tree with files moves the Thread's into an empty one, one way. The
 * folder's own `.git` is never written: the store and its indexes are the
 * app's.
 */
export function createLinking(deps: LinkingDeps) {
  const {db, userData, program} = deps

  async function git(...call: Parameters<Git>) {
    return createGit(program(), process.env)(...call)
  }

  function storeOf(treeId: string) {
    return storeOfTree(userData, treeId)
  }

  function indexOf(treeId: string, id: string) {
    return indexIn(storeOf(treeId), id)
  }

  async function treeHasFiles(treeId: string) {
    const copies = db
      .select()
      .from(workingCopies)
      .where(eq(workingCopies.treeId, treeId))
      .all()

    if (copies.some(row => !holdsNothingOrGone(folderOf(userData, row)))) {
      return true
    }

    const commits = db
      .selectDistinct({commit: replies.snapshotCommit})
      .from(replies)
      .where(and(eq(replies.treeId, treeId), isNotNull(replies.snapshotCommit)))
      .all()
      .flatMap(row => (row.commit === null ? [] : [row.commit]))

    return anyHoldsFiles(git, storeOf(treeId), commits)
  }

  async function snapshotAsItIs(treeId: string, id: string, folder: string) {
    const store = storeOf(treeId)
    const checkout = {folder, index: indexOf(treeId, id)}

    fs.mkdirSync(path.dirname(checkout.index), {recursive: true})

    try {
      const count = await countFiles(
        {git, entries: createGitEntries(program(), process.env)},
        store,
        checkout,
        MOST_LINKED_FILES
      )

      if (count <= MOST_LINKED_FILES) {
        return await takeLinkSnapshot(git, {store, ...checkout}, id)
      }
    } catch (error) {
      fs.rmSync(checkout.index, {force: true})

      if (error instanceof GitMissingError) throw error

      deps.report(errorOf(error))
      throw new Error(NOT_COPIED, {cause: error})
    }

    fs.rmSync(checkout.index, {force: true})
    throw new Error(TOO_MANY)
  }

  function saveLink(
    treeId: string,
    row: Pick<WorkingCopyRow, 'id' | 'folder' | 'headReplyId' | 'linkSnapshot'>,
    threadCopy: WorkingCopyRow | null
  ) {
    db.transaction(tx => {
      refuseBusy(tx, treeId)
      refuseTaken(tx, treeId, row.folder)

      if (threadCopy && row.headReplyId !== null) {
        const now = holding(tx, treeId, row.headReplyId)

        if (now?.id !== threadCopy.id) throw new Error(WRITING)
      }

      tx.insert(workingCopies)
        .values({...row, treeId, linked: true, filled: true})
        .run()

      if (threadCopy)
        tx.delete(workingCopies)
          .where(eq(workingCopies.id, threadCopy.id))
          .run()

      tx.update(trees)
        .set({linkedFolder: row.folder})
        .where(eq(trees.id, treeId))
        .run()
    })
  }

  /**
   * The Thread's files, from its Working copy or else its Snapshot; with no
   * files, its empty Working copy just goes.
   */
  async function bringFiles(
    treeId: string,
    row: {id: string; folder: string; headReplyId: string | null},
    {
      threadCopy,
      hasFiles,
    }: {threadCopy: WorkingCopyRow | null; hasFiles: boolean}
  ) {
    if (threadCopy) {
      if (hasFiles) await moveInto(folderOf(userData, threadCopy), row.folder)

      fs.rmSync(indexOf(treeId, threadCopy.id), {force: true})
      removeWorkingCopy(userData, threadCopy.folder).catch(deps.report)

      return
    }

    if (!hasFiles || row.headReplyId === null) return

    const {commit} = snapshotToFill(db, treeId, row.headReplyId)

    if (commit) {
      await checkOut(
        git,
        {
          store: storeOf(treeId),
          folder: row.folder,
          index: indexOf(treeId, row.id),
        },
        commit
      )
    }
  }

  /**
   * Puts the Tree back as it was before `saveLink`, its files included.
   * `kept` is what the folder held before files were brought in, if any were.
   */
  async function undoLink(
    treeId: string,
    row: {id: string; folder: string},
    {
      threadCopy,
      kept,
    }: {threadCopy: WorkingCopyRow | null; kept: ReadonlySet<string> | null}
  ) {
    db.transaction(tx => {
      tx.delete(workingCopies).where(eq(workingCopies.id, row.id)).run()

      if (threadCopy) tx.insert(workingCopies).values(threadCopy).run()

      tx.update(trees)
        .set({linkedFolder: null})
        .where(eq(trees.id, treeId))
        .run()
    })

    fs.rmSync(indexOf(treeId, row.id), {force: true})

    if (kept === null) return

    if (threadCopy) {
      await moveInto(row.folder, folderOf(userData, threadCopy), kept)

      return
    }

    for (const name of fs.readdirSync(row.folder)) {
      if (!kept.has(name)) {
        fs.rmSync(path.join(row.folder, name), {recursive: true, force: true})
      }
    }
  }

  /** `emptyOnly`: "Move the Tree's files to a folder…". */
  async function link(
    {treeId, replyId, folder}: LinkRequest,
    emptyOnly: boolean
  ) {
    const real = realFolder(folder)

    if (overlaps(fs.realpathSync.native(userData), real)) {
      throw new Error(APP_FOLDER)
    }

    refuseTaken(db, treeId, real)

    return deps.queue(treeId, async () => {
      refuseBusy(db, treeId)

      const hasFiles = await treeHasFiles(treeId)
      const id = randomUUIDv7()
      const headReplyId = replyId ?? newestReply(db, treeId)

      const threadCopy =
        headReplyId === null ? null : holding(db, treeId, headReplyId)

      const own = ownEntriesOf(
        real,
        threadCopy && folderOf(userData, threadCopy)
      )

      const empty = own !== null

      if ((hasFiles || emptyOnly) && !empty) return 'not-empty' as const

      const linkSnapshot =
        hasFiles || empty ? null : await snapshotAsItIs(treeId, id, real)

      const row = {id, folder: real, headReplyId, linkSnapshot}

      try {
        saveLink(treeId, row, threadCopy)
      } catch (error) {
        fs.rmSync(indexOf(treeId, id), {force: true})

        if (linkSnapshot !== null) {
          await dropLinkSnapshot(git, storeOf(treeId), id)
        }

        throw error
      }

      try {
        await bringFiles(treeId, row, {threadCopy, hasFiles})
      } catch (error) {
        deps.report(errorOf(error))

        try {
          await undoLink(treeId, row, {
            threadCopy,
            kept: hasFiles ? own : null,
          })
        } catch (undoError) {
          deps.report(errorOf(undoError))
          throw new Error(LEFT_BEHIND, {cause: undoError})
        }

        throw new Error(NOT_MOVED, {cause: error})
      }

      return 'linked' as const
    })
  }

  return {
    /**
     * "Work in a folder…", picking one with the user when `folder` is null.
     * Rejects with a message for the user.
     */
    workInFolder: async (request: WorkInFolderRequest) => {
      const folder =
        request.folder ?? (await deps.desktop.pickFolder('Work Here'))

      if (folder === null) return 'canceled' as const

      return link({...request, folder}, false)
    },

    /** One way, into a new or empty folder only. */
    moveFilesToFolder: async (request: WorkInFolderRequest) => {
      const folder =
        request.folder ?? (await deps.desktop.pickFolder('Move Here'))

      if (folder === null) return 'canceled' as const

      return link({...request, folder}, true)
    },
  }
}
