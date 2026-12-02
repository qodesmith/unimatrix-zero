import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {WorkingCopyRow, Writer} from './working-copies'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'
import {randomBytes, randomUUID, randomUUIDv7} from 'node:crypto'
import fs from 'node:fs'

import {errorOf} from './failures'
import {
  folderOf,
  indexIn,
  newFolderName,
  removeWorkingCopy,
  storeOfTree,
} from './folder'
import {leftOutOf} from './ignored'
import {heldAfter, snapshotToFill} from './snapshot-rows'
import {switchTo, takeSwapSnapshot} from './swap-store'
import {holding} from './working-copies'

const {trees, replies, workingCopies} = schema

const NOT_LINKED = 'This Tree doesn’t work in a folder.'

const NO_REPLY = 'That Reply no longer exists.'

const WRITING =
  'The AI is writing a Reply in one of these Threads. Try again once it finishes.'

const WRITING_IN_FOLDER =
  'The AI is writing a Reply in the folder. Try again once it finishes.'

const MOVED = 'The folder changed Thread meanwhile. Try again.'

const NOT_PUT =
  'The Thread couldn’t be put in the folder, so the folder holds the Thread it did. Try again.'

function folderGone(folder: string) {
  return `The folder ${folder} is gone. Put it back, then try again.`
}

interface FolderSwapsDeps {
  db: Database
  userData: string
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  versioned: (row: WorkingCopyRow) => VersionedFolder
  report: (error: Error) => void
  /** A Working copy that is gone stops being watched. */
  forgetFolder: (folder: string) => void
  /** After sync moves the folder to another Thread. */
  onFolderChanged: (treeId: string) => void
}

type Reader = Pick<Database, 'select'>

function linkedRow(db: Reader, treeId: string) {
  return (
    db
      .select()
      .from(workingCopies)
      .where(
        and(eq(workingCopies.treeId, treeId), eq(workingCopies.linked, true))
      )
      .get() ?? null
  )
}

function linkedFolderIn(db: Reader, treeId: string) {
  return (
    db
      .select({folder: trees.linkedFolder, sync: trees.syncFolder})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get() ?? null
  )
}

function runningIn(db: Reader, row: WorkingCopyRow | null) {
  if (!row) return false

  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(
        and(eq(replies.workingCopyId, row.id), eq(replies.status, 'streaming'))
      )
      .get() !== undefined
  )
}

function writingIn(db: Reader, treeId: string) {
  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(and(eq(replies.treeId, treeId), eq(replies.status, 'streaming')))
      .get() !== undefined
  )
}

function replyRow(db: Reader, treeId: string, replyId: string) {
  return (
    db
      .select({
        snapshotCommit: replies.snapshotCommit,
        noSnapshot: replies.noSnapshot,
      })
      .from(replies)
      .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
      .get() ?? null
  )
}

/** What the folder held when its Thread's last Reply finished, if known. */
function folderHeld(db: Reader, linked: WorkingCopyRow) {
  if (linked.linkSnapshot !== null) return linked.linkSnapshot

  const head = linked.headReplyId
  const row = head === null ? null : replyRow(db, linked.treeId, head)

  return row ? heldAfter(row) : undefined
}

/** What a swap changes in the rows, kept to put them back. */
interface Swap {
  treeId: string
  replyId: string
  linked: WorkingCopyRow | null
  /** The new Linked folder row, when the folder had none. */
  linkedId: string
  incoming: WorkingCopyRow | null
  linkSnapshot: string | null
  leaving: typeof workingCopies.$inferInsert | null
}

/** A Prompt sent while the swap read the folder can change its rows. */
function refuseChanged(tx: Writer, swap: Swap, folder: string) {
  const now = linkedRow(tx, swap.treeId)

  if (
    linkedFolderIn(tx, swap.treeId)?.folder !== folder ||
    now?.id !== swap.linked?.id ||
    now?.headReplyId !== swap.linked?.headReplyId ||
    holding(tx, swap.treeId, swap.replyId)?.id !== swap.incoming?.id
  ) {
    throw new Error(MOVED)
  }

  if (runningIn(tx, swap.linked) || runningIn(tx, swap.incoming)) {
    throw new Error(WRITING)
  }
}

/**
 * "Put this Thread in the folder", "Keep the folder in sync with the
 * selected Thread" and "Stop working in this folder". A swap snapshots the
 * folder first, then replaces the files its Snapshots hold; what they leave
 * out stays.
 */
export function createFolderSwaps({
  db,
  userData,
  git,
  queue,
  versioned,
  report,
  forgetFolder,
  onFolderChanged,
}: FolderSwapsDeps) {
  function storeOf(treeId: string) {
    return storeOfTree(userData, treeId)
  }

  function indexOf(treeId: string, id: string) {
    return indexIn(storeOf(treeId), id)
  }

  function inFolder(treeId: string, folder: string, id: string) {
    return {
      store: storeOf(treeId),
      folder,
      index: indexOf(treeId, id),
      excludesFrom: folder,
    }
  }

  /** The files the incoming Thread brings, its hand edits included. */
  async function incomingFiles(
    treeId: string,
    replyId: string,
    incoming: WorkingCopyRow | null
  ) {
    if (incoming?.filled) {
      const reply = replyRow(db, treeId, replyId)

      return {
        commit: await takeSwapSnapshot(git, versioned(incoming), {
          id: randomUUIDv7(),
          parent: (reply && heldAfter(reply)) ?? null,
        }),
        linkSnapshot: null,
      }
    }

    return {
      commit:
        incoming?.handEdits ??
        incoming?.linkSnapshot ??
        snapshotToFill(db, treeId, replyId).commit,
      linkSnapshot: incoming?.linkSnapshot ?? null,
    }
  }

  /**
   * The outgoing Thread's row, holding the folder as it left, when its next
   * Reply can't start from its last Snapshot alone.
   */
  function leavingRow(
    linked: WorkingCopyRow | null,
    {
      id,
      left,
      held,
    }: {id: string; left: string; held: string | null | undefined}
  ): typeof workingCopies.$inferInsert | null {
    if (!linked?.headReplyId) return null

    const asLinked = linked.linkSnapshot !== null || held === undefined

    if (!asLinked && left === held) return null

    return {
      id,
      treeId: linked.treeId,
      folder: newFolderName(userData, linked.treeId, () =>
        randomBytes(4).toString('hex')
      ),
      headReplyId: linked.headReplyId,
      filled: false,
      linkSnapshot: asLinked ? left : null,
      handEdits: asLinked ? null : left,
    }
  }

  function saveSwap(swap: Swap, folder: string) {
    db.transaction(tx => {
      refuseChanged(tx, swap, folder)

      if (swap.incoming) {
        tx.delete(workingCopies)
          .where(eq(workingCopies.id, swap.incoming.id))
          .run()
      }

      if (swap.linked) {
        tx.update(workingCopies)
          .set({headReplyId: swap.replyId, linkSnapshot: swap.linkSnapshot})
          .where(eq(workingCopies.id, swap.linked.id))
          .run()
      } else {
        tx.insert(workingCopies)
          .values({
            id: swap.linkedId,
            treeId: swap.treeId,
            folder,
            linked: true,
            filled: true,
            headReplyId: swap.replyId,
            linkSnapshot: swap.linkSnapshot,
          })
          .run()
      }

      if (swap.leaving) tx.insert(workingCopies).values(swap.leaving).run()
    })
  }

  function undoSwap(swap: Swap) {
    db.transaction(tx => {
      if (swap.leaving?.id) {
        tx.delete(workingCopies)
          .where(eq(workingCopies.id, swap.leaving.id))
          .run()
      }

      tx.delete(workingCopies).where(eq(workingCopies.id, swap.linkedId)).run()

      if (swap.linked) tx.insert(workingCopies).values(swap.linked).run()

      if (swap.incoming) tx.insert(workingCopies).values(swap.incoming).run()
    })
  }

  /** The incoming Thread's own Working copy goes once its files are in. */
  function removeIncoming(treeId: string, incoming: WorkingCopyRow | null) {
    if (!incoming?.filled || incoming.linked) return

    fs.rmSync(indexOf(treeId, incoming.id), {force: true})
    forgetFolder(folderOf(userData, incoming))
    removeWorkingCopy(userData, incoming.folder).catch(caught => {
      report(errorOf(caught))
    })
  }

  /** Returns false when the Thread already is in the folder. */
  async function putIn(treeId: string, replyId: string) {
    const folder = linkedFolderIn(db, treeId)?.folder ?? null

    if (folder === null) throw new Error(NOT_LINKED)

    if (!replyRow(db, treeId, replyId)) throw new Error(NO_REPLY)

    const linked = linkedRow(db, treeId)

    if (linked?.headReplyId === replyId) return false

    const incoming = holding(db, treeId, replyId)

    if (runningIn(db, linked) || runningIn(db, incoming)) {
      throw new Error(WRITING)
    }

    if (!fs.existsSync(folder)) throw new Error(folderGone(folder))

    const linkedId = linked?.id ?? randomUUIDv7()
    const copy = inFolder(treeId, folder, linkedId)
    const held = linked ? folderHeld(db, linked) : null
    const leavingId = randomUUIDv7()

    const left = await takeSwapSnapshot(git, copy, {
      id: leavingId,
      parent: held ?? null,
    })

    const entering = await incomingFiles(treeId, replyId, incoming)

    const plan: Swap = {
      treeId,
      replyId,
      linked,
      linkedId,
      incoming,
      linkSnapshot: entering.linkSnapshot,
      leaving: leavingRow(linked, {id: leavingId, left, held}),
    }

    saveSwap(plan, folder)

    try {
      await switchTo(git, copy, entering.commit)
    } catch (error) {
      report(errorOf(error))
      undoSwap(plan)
      await switchTo(git, copy, left)
      throw new Error(NOT_PUT, {cause: error})
    }

    removeIncoming(treeId, incoming)

    return true
  }

  /** The Thread ending at the Reply the user selects last, for each Tree. */
  const wanted = new Map<string, string>()

  /** Waits while a Reply is written in the Tree; `replyFinished` goes on. */
  function catchUp(treeId: string) {
    const replyId = wanted.get(treeId)

    if (replyId === undefined || !linkedFolderIn(db, treeId)?.sync) return

    if (linkedRow(db, treeId)?.headReplyId === replyId) return

    if (writingIn(db, treeId)) return

    void follow(treeId, replyId)
  }

  async function follow(treeId: string, replyId: string) {
    try {
      const moved = await queue(treeId, async () => {
        if (wanted.get(treeId) !== replyId || writingIn(db, treeId)) {
          return false
        }

        return putIn(treeId, replyId)
      })

      if (moved) onFolderChanged(treeId)
    } catch (error) {
      report(errorOf(error))
    }
  }

  /** Ignored files aren't in the store, so a copy rebuilt from it lacks them. */
  async function missingIn(treeId: string, folder: string) {
    try {
      return await leftOutOf(
        git,
        inFolder(treeId, folder, `left-out.${randomUUID()}`)
      )
    } catch (error) {
      report(errorOf(error))

      return null
    }
  }

  async function stop(treeId: string) {
    const folder = linkedFolderIn(db, treeId)?.folder ?? null

    if (folder === null) throw new Error(NOT_LINKED)

    const linked = linkedRow(db, treeId)

    if (runningIn(db, linked)) throw new Error(WRITING_IN_FOLDER)

    const missing = linked ? await missingIn(treeId, folder) : []

    db.transaction(tx => {
      if (runningIn(tx, linked)) throw new Error(WRITING_IN_FOLDER)

      tx.update(trees)
        .set({linkedFolder: null, syncFolder: false})
        .where(eq(trees.id, treeId))
        .run()

      if (!linked) return

      if (linked.headReplyId === null) {
        tx.delete(workingCopies).where(eq(workingCopies.id, linked.id)).run()

        return
      }

      tx.update(workingCopies)
        .set({
          linked: false,
          filled: false,
          folder: newFolderName(userData, treeId, () =>
            randomBytes(4).toString('hex')
          ),
          missingFiles: missing ?? [],
          missingUnknown: missing === null,
        })
        .where(eq(workingCopies.id, linked.id))
        .run()
    })

    if (linked) fs.rmSync(indexOf(treeId, linked.id), {force: true})

    wanted.delete(treeId)
    forgetFolder(folder)
  }

  return {
    putThreadInFolder: async (treeId: string, replyId: string) => {
      await queue(treeId, async () => putIn(treeId, replyId))
    },

    stopWorkingInFolder: async (treeId: string) =>
      queue(treeId, async () => stop(treeId)),

    setFolderSync: (treeId: string, sync: boolean) => {
      if ((linkedFolderIn(db, treeId)?.folder ?? null) === null) {
        throw new Error(NOT_LINKED)
      }

      db.update(trees).set({syncFolder: sync}).where(eq(trees.id, treeId)).run()

      if (sync) catchUp(treeId)
    },

    /** The Reply the file tree shows, which sync follows. */
    shown(shown: {treeId: string; replyId: string} | null) {
      if (!shown) return

      wanted.set(shown.treeId, shown.replyId)
      catchUp(shown.treeId)
    },

    replyFinished(treeId: string) {
      catchUp(treeId)
    },
  }
}
