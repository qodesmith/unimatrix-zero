import type {Database} from '#modules/database/main'
import type {SnapshotPair} from './changes'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'

const {prompts, replies} = schema

type ReplyRow = typeof replies.$inferSelect

/**
 * What the folder held as a Reply finished: its Snapshot, null when it
 * finished with no files, undefined when that is unknown.
 */
export function heldAfter({
  snapshotCommit,
  noSnapshot,
}: Pick<ReplyRow, 'snapshotCommit' | 'noSnapshot'>) {
  if (snapshotCommit) return snapshotCommit

  return noSnapshot === 'no-files' ? null : undefined
}

function parentSnapshots(rows: SnapshotRow[]) {
  const byId = new Map(rows.map(row => [row.replyId, row]))

  return (replyId: string): string | null => {
    let above = byId.get(byId.get(replyId)?.parentReplyId ?? '')

    while (above?.snapshotCommit === null) {
      above = byId.get(above.parentReplyId ?? '')
    }

    return above?.snapshotCommit ?? null
  }
}

/** What a Reply's changes count from: its `filesFrom`, or the one above. */
export function changesFrom(rows: SnapshotRow[]) {
  const parentOf = parentSnapshots(rows)
  const byId = new Map(rows.map(row => [row.replyId, row]))

  return (replyId: string): string | null =>
    byId.get(replyId)?.filesFrom ?? parentOf(replyId)
}

export function snapshotPairs(rows: SnapshotRow[]): SnapshotPair[] {
  const before = changesFrom(rows)

  return rows.flatMap(({replyId, snapshotCommit}) => {
    const from = before(replyId)

    return snapshotCommit === null || snapshotCommit === from
      ? []
      : [{turnId: replyId, from, to: snapshotCommit}]
  })
}

export function snapshotRows(db: Database, treeId: string) {
  return db
    .select({
      replyId: replies.id,
      parentReplyId: prompts.parentReplyId,
      snapshotCommit: replies.snapshotCommit,
      filesFrom: replies.filesFrom,
    })
    .from(replies)
    .innerJoin(prompts, eq(prompts.id, replies.promptId))
    .where(eq(replies.treeId, treeId))
    .all()
}

export type SnapshotRow = ReturnType<typeof snapshotRows>[number]

export function missesSnapshot(db: Database, replyId: string) {
  const row = db
    .select({
      status: replies.status,
      snapshotCommit: replies.snapshotCommit,
      noSnapshot: replies.noSnapshot,
    })
    .from(replies)
    .where(eq(replies.id, replyId))
    .get()

  return (
    row !== undefined &&
    row.status !== 'streaming' &&
    row.snapshotCommit === null &&
    row.noSnapshot !== 'no-files'
  )
}

export function ownFilesFrom(
  db: Pick<Database, 'select'>,
  replyId: string | null
) {
  if (replyId === null) return null

  return (
    db
      .select({filesFrom: replies.filesFrom})
      .from(replies)
      .where(eq(replies.id, replyId))
      .get()?.filesFrom ?? null
  )
}

/**
 * The Snapshot a Working copy started for a Reply begins from: the one its
 * changes count from when that isn't the one above it.
 */
export function snapshotToStart(
  db: Database,
  treeId: string,
  {replyId, parentReplyId}: {replyId: string; parentReplyId: string | null}
) {
  const own = ownFilesFrom(db, replyId)

  if (own) return {commit: own, older: false}

  if (parentReplyId === null) return {commit: null, older: false}

  return snapshotToFill(db, treeId, parentReplyId)
}

/**
 * The Snapshot a new Working copy starts from: its parent Reply's, or the
 * nearest one above when the parent's failed.
 */
export function snapshotToFill(
  db: Database,
  treeId: string,
  parentReplyId: string
) {
  const own = db
    .select({commit: replies.snapshotCommit, noSnapshot: replies.noSnapshot})
    .from(replies)
    .where(eq(replies.id, parentReplyId))
    .get()

  return {
    commit: own?.commit ?? changesFrom(snapshotRows(db, treeId))(parentReplyId),
    older: !own?.commit && own?.noSnapshot !== 'no-files',
  }
}
