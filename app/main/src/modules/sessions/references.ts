import type {Database, ReadOnlyDatabase} from '#modules/database/main'
import type {ProviderId} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {ProviderIdSchema} from '@uz/contract/providers'
import {and, eq, sql} from 'drizzle-orm'
import {z} from 'zod'

const {compactions, sessionEntries, sessionFiles} = schema

const ReferenceRowSchema = z.object({
  tree_id: z.string(),
  reply_id: z.string(),
  provider: ProviderIdSchema,
  session_id: z.string(),
})

/** A Codex Subagent's rollout is a session of its own, keyed by its id. */
export function sessionReferences(db: Pick<Database, 'all'>, treeId?: string) {
  const ofTree = treeId === undefined ? sql`` : sql`AND r.tree_id = ${treeId}`

  return db
    .all(
      sql`SELECT r.tree_id, r.id AS reply_id, r.provider, r.session_id
        FROM replies r
        WHERE r.session_id IS NOT NULL ${ofTree}
        UNION ALL
        SELECT r.tree_id, r.id, r.provider, json_extract(s.value, '$.id')
        FROM replies r, json_each(r.subagents) s
        WHERE r.provider = 'chatgpt' AND json_extract(s.value, '$.id') IS NOT NULL ${ofTree}`
    )
    .map(row => {
      const parsed = ReferenceRowSchema.parse(row)

      return {
        treeId: parsed.tree_id,
        replyId: parsed.reply_id,
        provider: parsed.provider,
        sessionId: parsed.session_id,
      }
    })
}

export function sessionKey(provider: ProviderId, sessionId: string) {
  return `${provider}\0${sessionId}`
}

const SizeRowSchema = z.object({
  provider: ProviderIdSchema,
  session_id: z.string(),
  bytes: z.number(),
})

/** The app's copy of each session, keyed by `sessionKey`. */
export function sessionSizes(db: ReadOnlyDatabase) {
  const rows = db.all(
    sql`SELECT provider, session_id, sum(bytes) AS bytes FROM (
        SELECT provider, session_id, length(entry) AS bytes FROM session_entries
        UNION ALL
        SELECT provider, session_id, length(data) FROM session_files
      ) GROUP BY provider, session_id`
  )

  return new Map(
    rows.map(row => {
      const {provider, session_id, bytes} = SizeRowSchema.parse(row)

      return [sessionKey(provider, session_id), bytes]
    })
  )
}

function keptSessions(db: Pick<Database, 'selectDistinct'>) {
  function select(table: typeof sessionEntries | typeof sessionFiles) {
    return db
      .selectDistinct({provider: table.provider, sessionId: table.sessionId})
      .from(table)
      .all()
  }

  return [
    ...select(sessionEntries),
    ...select(sessionFiles),
    ...db
      .selectDistinct({
        provider: compactions.provider,
        sessionId: compactions.sessionId,
      })
      .from(compactions)
      .all(),
  ]
}

export interface KeptSession {
  provider: ProviderId
  sessionId: string
}

/**
 * Deletes the app's copy of every session no Reply references, and returns
 * their ids by Provider, with each of `formerlyReferenced` no Reply references
 * now: a deleted Reply's Subagent copies went with it. Run only while no Reply
 * streams: a new session's data comes before its Reply names it.
 */
export function deleteUnreferencedSessions(
  db: Database,
  formerlyReferenced: KeptSession[] = []
) {
  return db.transaction(tx => {
    const referenced = new Set(
      sessionReferences(tx).map(({provider, sessionId}) =>
        sessionKey(provider, sessionId)
      )
    )

    const removed = new Map<ProviderId, Set<string>>()

    function markRemoved({provider, sessionId}: KeptSession) {
      removed.set(provider, (removed.get(provider) ?? new Set()).add(sessionId))
    }

    for (const {provider, sessionId} of keptSessions(tx)) {
      if (referenced.has(sessionKey(provider, sessionId))) continue

      for (const table of [sessionEntries, sessionFiles, compactions]) {
        tx.delete(table)
          .where(
            and(eq(table.provider, provider), eq(table.sessionId, sessionId))
          )
          .run()
      }

      markRemoved({provider, sessionId})
    }

    for (const session of formerlyReferenced) {
      if (!referenced.has(sessionKey(session.provider, session.sessionId))) {
        markRemoved(session)
      }
    }

    return removed
  })
}
