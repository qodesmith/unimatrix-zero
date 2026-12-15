import type {Database} from '#modules/database/main'
import type {PlannedClaim} from '#modules/tree-files/main'
import type {NewPrompt} from './types'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'

import {recovery} from './continuation'
import {failedToReplace} from './deletion'

const {replies} = schema

function replyGone(db: Database, treeId: string, replyId: string) {
  const row = db
    .select({id: replies.id})
    .from(replies)
    .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
    .get()

  return row === undefined
}

/**
 * The Working copy claim a send would make, read before it saves any. Null when
 * the Reply it answers is gone.
 */
export function plannedSend(
  db: Database,
  {treeId, parentReplyId}: Pick<NewPrompt, 'treeId' | 'parentReplyId'>
): PlannedClaim | null {
  if (parentReplyId !== null && replyGone(db, treeId, parentReplyId)) {
    return null
  }

  const failed = failedToReplace(db, treeId, parentReplyId)

  return {
    treeId,
    replyId: null,
    parentReplyId,
    replaced: failed?.replyIds ?? [],
  }
}

/** Null when the Reply can't be retried. */
export function plannedRetry(
  db: Database,
  {treeId, replyId}: {treeId: string; replyId: string}
): PlannedClaim | null {
  const recovered = recovery(db, treeId, replyId)

  return (
    recovered && {
      treeId,
      replyId,
      parentReplyId: recovered.parentReplyId,
      replaced: [replyId],
    }
  )
}
