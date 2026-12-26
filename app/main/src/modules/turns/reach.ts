import type {Database} from '#modules/database/main'
import type {ReplySession} from '@uz/contract/host'

import {schema} from '#modules/database/main'
import {positionOf} from '#modules/sessions/main'
import {eq} from 'drizzle-orm'

const {compactions} = schema

export function compactedAfter(db: Database, sessionId: string, uuid: string) {
  const at = positionOf(db, sessionId, uuid)

  if (at === null) return false

  return db
    .select({boundaryId: compactions.boundaryId})
    .from(compactions)
    .where(eq(compactions.sessionId, sessionId))
    .all()
    .some(({boundaryId}) => {
      const boundary =
        boundaryId === null ? null : positionOf(db, sessionId, boundaryId)

      return boundary !== null && boundary > at
    })
}

export function targetOf(session: Exclude<ReplySession, {type: 'continue'}>) {
  return session.type === 'cut'
    ? (session.keepThrough ?? session.messageId)
    : session.messageId
}

/** Claude can't find an entry from before a Compaction, except through a fork. */
export function reaching<Session extends ReplySession>(
  db: Database,
  session: Session,
  target: string | null
): Session | Extract<ReplySession, {type: 'fork'}> {
  if (target === null || !compactedAfter(db, session.sessionId, target)) {
    return session
  }

  return {
    type: 'fork',
    sessionId: session.sessionId,
    messageId: target,
    servedThrough: target,
  }
}
