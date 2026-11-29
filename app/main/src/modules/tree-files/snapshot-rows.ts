import type {Database} from '#modules/database/main'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'

const {prompts, replies, trees} = schema

export function parentSnapshots(rows: SnapshotRow[]) {
  const byId = new Map(rows.map(row => [row.replyId, row]))

  return (replyId: string): string | null => {
    let above = byId.get(byId.get(replyId)?.parentReplyId ?? '')

    while (above?.snapshotCommit === null) {
      above = byId.get(above.parentReplyId ?? '')
    }

    return above?.snapshotCommit ?? null
  }
}

export function snapshotRows(db: Database, treeId: string) {
  return db
    .select({
      replyId: replies.id,
      parentReplyId: prompts.parentReplyId,
      snapshotCommit: replies.snapshotCommit,
    })
    .from(replies)
    .innerJoin(prompts, eq(prompts.id, replies.promptId))
    .where(eq(replies.treeId, treeId))
    .all()
}

export type SnapshotRow = ReturnType<typeof snapshotRows>[number]

export function setupCommandOf(db: Database, treeId: string) {
  return (
    db
      .select({command: trees.setupCommand})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get()?.command ?? null
  )
}
