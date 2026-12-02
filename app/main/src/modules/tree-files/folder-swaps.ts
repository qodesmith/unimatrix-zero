import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {WorkingCopyRow, Writer} from './working-copies'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'
import {randomUUID, randomUUIDv7} from 'node:crypto'
import fs from 'node:fs'

import {errorOf} from './failures'
import {folderOf, indexIn, removeWorkingCopy, storeOfTree} from './folder'
import {
  endsThread,
  folderHeld,
  folderOrRefuse,
  linkedFolderIn,
  linkedRow,
  newCopyFolder,
  replyRow,
  runningIn,
  writingIn,
} from './folder-rows'
import {leftOutOf} from './ignored'
import {heldAfter, snapshotToFill} from './snapshot-rows'
import {refuseOverwrites, switchTo, takeSwapSnapshot} from './swap-store'
import {holding} from './working-copies'

const {trees, workingCopies} = schema

const NO_REPLY = 'That Reply no longer exists.'

const EARLIER_TURN =
  'That is an earlier Turn of a Thread. Select the last Reply of the Thread you want in the folder.'

const WRITING =
  'The AI is writing a Reply in one of these Threads. Try again once it finishes.'

const WRITING_IN_FOLDER =
  'The AI is writing a Reply in the folder. Try again once it finishes.'

const MOVED = 'The folder changed Thread meanwhile. Try again.'

const NOT_PUT =
  'The Thread couldn’t be put in the folder, so the folder holds the Thread it did. Try again.'

const PART_PUT =
  'The Thread is in the folder, but some of its files couldn’t be written there.'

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

/** What a swap changes in the rows, kept to put them back. */
interface Swap {
  treeId: string
  replyId: string
  linked: WorkingCopyRow | null
  /**
   * The Linked folder row's id: `linked`'s, or a new one when the folder had
   * none.
   */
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
      folder: newCopyFolder(userData, linked.treeId),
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

  /**
   * Only while no Prompt took the rows since: a Reply then runs where they
   * now say, and its Working copy is filled again. Returns whether it did.
   */
  function undoSwap(swap: Swap) {
    return db.transaction(tx => {
      const leaving = swap.leaving?.id
        ? holding(tx, swap.treeId, swap.leaving.headReplyId ?? '')
        : null

      if (
        linkedRow(tx, swap.treeId)?.headReplyId !== swap.replyId ||
        (leaving?.id ?? null) !== (swap.leaving?.id ?? null)
      ) {
        return false
      }

      if (swap.leaving?.id) {
        tx.delete(workingCopies)
          .where(eq(workingCopies.id, swap.leaving.id))
          .run()
      }

      tx.delete(workingCopies).where(eq(workingCopies.id, swap.linkedId)).run()

      if (swap.linked) tx.insert(workingCopies).values(swap.linked).run()

      if (swap.incoming) tx.insert(workingCopies).values(swap.incoming).run()

      return true
    })
  }

  /**
   * The incoming Thread's own Working copy goes once its files are in, with
   * whatever part of it a failed fill left.
   */
  function removeIncoming(treeId: string, incoming: WorkingCopyRow | null) {
    if (!incoming || incoming.linked) return

    fs.rmSync(indexOf(treeId, incoming.id), {force: true})
    forgetFolder(folderOf(userData, incoming))
    removeWorkingCopy(userData, incoming.folder).catch(caught => {
      report(errorOf(caught))
    })
  }

  async function switchBack(copy: VersionedFolder, left: string) {
    try {
      await switchTo(git, copy, left)
    } catch (error) {
      report(errorOf(error))
    }
  }

  async function switchAgain(copy: VersionedFolder, entering: string | null) {
    try {
      await switchTo(git, copy, entering)
    } catch (error) {
      report(errorOf(error))
      throw new Error(PART_PUT, {cause: error})
    }
  }

  /** Returns false when the Thread already is in the folder. */
  async function putIn(treeId: string, replyId: string) {
    const folder = folderOrRefuse(db, treeId)

    if (!replyRow(db, treeId, replyId)) throw new Error(NO_REPLY)

    const linked = linkedRow(db, treeId)

    if (linked?.headReplyId === replyId) return false

    if (!endsThread(db, treeId, replyId)) throw new Error(EARLIER_TURN)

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

    await refuseOverwrites(git, copy, {left, entering: entering.commit})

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

      if (undoSwap(plan)) {
        await switchBack(copy, left)
        throw new Error(NOT_PUT, {cause: error})
      }

      // A Prompt took the rows meanwhile, and its Reply starts in the folder.
      removeIncoming(treeId, incoming)
      await switchAgain(copy, entering.commit)

      return true
    }

    removeIncoming(treeId, incoming)

    return true
  }

  /** The Reply the Files section shows last, for each Tree. */
  const wanted = new Map<string, string>()

  /** Waits while a Reply is written in the Tree; `replyFinished` goes on. */
  function catchUp(treeId: string) {
    const replyId = wanted.get(treeId)

    if (replyId === undefined || !follows(treeId, replyId)) return

    void follow(treeId, replyId)
  }

  /** Viewing an earlier Turn never touches the folder. */
  function follows(treeId: string, replyId: string) {
    return (
      wanted.get(treeId) === replyId &&
      linkedFolderIn(db, treeId)?.sync === true &&
      linkedRow(db, treeId)?.headReplyId !== replyId &&
      !writingIn(db, treeId) &&
      endsThread(db, treeId, replyId)
    )
  }

  async function follow(treeId: string, replyId: string) {
    try {
      const moved = await queue(treeId, async () =>
        follows(treeId, replyId) ? putIn(treeId, replyId) : false
      )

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
    const folder = folderOrRefuse(db, treeId)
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
          folder: newCopyFolder(userData, treeId),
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
      folderOrRefuse(db, treeId)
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
