import type {Database} from '#modules/database/main'

import {schema} from '#modules/database/main'
import {and, eq, inArray, isNotNull} from 'drizzle-orm'
import {randomBytes} from 'node:crypto'

import {newFolderName} from './folder'

const {workingCopies, replies, trees} = schema

export type WorkingCopyRow = typeof workingCopies.$inferSelect

type Reader = Pick<Database, 'select'>

export type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>

export function holding(db: Database, treeId: string, replyId: string) {
  return (
    db
      .select()
      .from(workingCopies)
      .where(
        and(
          eq(workingCopies.treeId, treeId),
          eq(workingCopies.headReplyId, replyId)
        )
      )
      .get() ?? null
  )
}

function workingCopyOfReply(db: Database, replyId: string) {
  const row = db
    .select({id: replies.workingCopyId})
    .from(replies)
    .where(eq(replies.id, replyId))
    .get()

  return row?.id ?? null
}

export function sourceOf(db: Database, replyId: string | null) {
  const id = replyId === null ? null : workingCopyOfReply(db, replyId)

  if (id === null) return null

  return db.select().from(workingCopies).where(eq(workingCopies.id, id)).get()
}

/** A Reply runs there from when it is saved until it finishes. */
export function replyRunningIn(db: Database, workingCopyId: string) {
  return (
    db
      .select({id: replies.id})
      .from(replies)
      .where(
        and(
          eq(replies.workingCopyId, workingCopyId),
          eq(replies.status, 'streaming')
        )
      )
      .get() !== undefined
  )
}

export interface Claim {
  treeId: string
  replyId: string
  parentReplyId: string | null
  /** Replies the Prompt replaces, or the one a Retry runs again. */
  replaced: string[]
}

/** A Thread goes on in the Working copy that holds the Reply it answers. */
function reused(db: Reader, {treeId, parentReplyId, replaced}: Claim) {
  const heads = [
    ...replaced,
    ...(parentReplyId === null ? [] : [parentReplyId]),
  ]

  if (heads.length === 0) return null

  const found = db
    .select()
    .from(workingCopies)
    .where(
      and(
        eq(workingCopies.treeId, treeId),
        inArray(workingCopies.headReplyId, heads)
      )
    )
    .all()

  return (
    heads.flatMap(head => found.filter(row => row.headReplyId === head))[0] ??
    null
  )
}

function hasWorkingCopy(db: Reader, treeId: string) {
  return (
    db
      .select({id: workingCopies.id})
      .from(workingCopies)
      .where(eq(workingCopies.treeId, treeId))
      .get() !== undefined
  )
}

/**
 * Records which Working copy the Reply runs in, making the row of a new one.
 * A Tree's first is its own folder in `trees/`.
 */
export function claimWorkingCopy(tx: Writer, userData: string, claim: Claim) {
  const {treeId, replyId, parentReplyId} = claim

  const found = reused(tx, claim)

  const first = !found && parentReplyId === null && !hasWorkingCopy(tx, treeId)

  const row =
    found ??
    tx
      .insert(workingCopies)
      .values({
        treeId,
        filled: first,
        folder: first
          ? `trees/${treeId}`
          : newFolderName(
              userData,
              treeId,
              // Short, so `claude`'s project folder name for it is never cut.
              () => randomBytes(4).toString('hex')
            ),
      })
      .returning()
      .get()

  tx.update(workingCopies)
    .set({headReplyId: replyId})
    .where(eq(workingCopies.id, row.id))
    .run()

  tx.update(replies)
    .set({workingCopyId: row.id})
    .where(eq(replies.id, replyId))
    .run()

  return {...row, headReplyId: replyId}
}

export function saveFilled(
  db: Database,
  id: string,
  notes: Pick<
    WorkingCopyRow,
    'missingFiles' | 'missingUnknown' | 'olderSnapshot' | 'setupFailure'
  >
) {
  db.update(workingCopies)
    .set({...notes, filled: true})
    .where(eq(workingCopies.id, id))
    .run()
}

export function setupCommandOf(db: Database, treeId: string) {
  return (
    db
      .select({command: trees.setupCommand})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get()?.command ?? null
  )
}

/** The rows of Working copies whose last Reply is gone, now removed. */
export function removeHeadless(tx: Writer, treeId: string) {
  const rows = tx
    .select({
      id: workingCopies.id,
      folder: workingCopies.folder,
      headReplyId: workingCopies.headReplyId,
    })
    .from(workingCopies)
    .where(
      and(
        eq(workingCopies.treeId, treeId),
        isNotNull(workingCopies.headReplyId)
      )
    )
    .all()

  const existing = new Set(
    tx
      .select({id: replies.id})
      .from(replies)
      .where(eq(replies.treeId, treeId))
      .all()
      .map(reply => reply.id)
  )

  const gone = rows.filter(row => !existing.has(row.headReplyId ?? ''))

  if (gone.length > 0) {
    tx.delete(workingCopies)
      .where(
        inArray(
          workingCopies.id,
          gone.map(row => row.id)
        )
      )
      .run()
  }

  return gone
}
