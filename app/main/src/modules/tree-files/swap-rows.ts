import type {Database} from '#modules/database/main'
import type {WorkingCopyRow, Writer} from './working-copies'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'

import {linkedFolderIn, linkedRow, runningIn} from './folder-rows'
import {holding} from './working-copies'

const {workingCopies} = schema

export const WRITING =
  'The AI is writing a Reply in one of these Threads. Try again once it finishes.'

const MOVED = 'The folder changed Thread meanwhile. Try again.'

/** What a swap changes in the rows, kept to put them back. */
export interface Swap {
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

export function saveSwap(db: Database, swap: Swap, folder: string) {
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
export function undoSwap(db: Database, swap: Swap) {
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
