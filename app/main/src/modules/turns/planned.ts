import type {Database} from '#modules/database/main'
import type {PlannedClaim} from '#modules/tree-files/main'

import {recovery} from './continuation'
import {failedToReplace} from './deletion'

/** The Working copy claim a send would make, read before it saves any. */
export function plannedSend(
  db: Database,
  {treeId, parentReplyId}: {treeId: string; parentReplyId: string | null}
): PlannedClaim {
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
