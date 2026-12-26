import type {Database} from '#modules/database/main'
import type {Claim, PlannedClaim} from '#modules/tree-files/main'
import type {Recovery} from './continuation'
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

export function sendClaim(
  {treeId, parentReplyId}: Pick<NewPrompt, 'treeId' | 'parentReplyId'>,
  failed: ReturnType<typeof failedToReplace>
): PlannedClaim {
  return {
    treeId,
    replyId: null,
    parentReplyId,
    replaced: failed?.replyIds ?? [],
  }
}

export function retryClaim(
  {treeId, replyId}: Pick<Claim, 'treeId' | 'replyId'>,
  {parentReplyId}: Pick<Recovery, 'parentReplyId'>
): Claim {
  return {treeId, replyId, parentReplyId, replaced: [replyId]}
}

/** Read before the send saves any claim. */
export function plannedSend(
  db: Database,
  {treeId, parentReplyId}: Pick<NewPrompt, 'treeId' | 'parentReplyId'>
): PlannedClaim | null {
  if (parentReplyId !== null && replyGone(db, treeId, parentReplyId)) {
    return null
  }

  return sendClaim(
    {treeId, parentReplyId},
    failedToReplace(db, treeId, parentReplyId)
  )
}

export function plannedRetry(
  db: Database,
  retried: Pick<Claim, 'treeId' | 'replyId'>
): PlannedClaim | null {
  const recovered = recovery(db, retried.treeId, retried.replyId)

  return recovered && retryClaim(retried, recovered)
}
