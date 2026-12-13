import type {Database} from '#modules/database/main'
import type {ArchivedSessionLine, ArchivedTree} from '@uz/contract/archives'

import {schema} from '#modules/database/main'
import {and, asc, eq} from 'drizzle-orm'

const {sessionEntries, sessionFiles} = schema

type Session = ArchivedTree['sessions'][number]

function lineOf(line: ArchivedSessionLine) {
  return `${JSON.stringify(line)}\n`
}

/** The app's copy of a session, as opaque bytes (ADR 0004). */
export function sessionLines(db: Database, {provider, sessionId}: Session) {
  const entries = db
    .select()
    .from(sessionEntries)
    .where(
      and(
        eq(sessionEntries.provider, provider),
        eq(sessionEntries.sessionId, sessionId)
      )
    )
    .orderBy(
      asc(sessionEntries.projectKey),
      asc(sessionEntries.subpath),
      asc(sessionEntries.position)
    )
    .all()
    .map(row =>
      lineOf({
        kind: 'entry',
        projectKey: row.projectKey,
        subpath: row.subpath,
        position: row.position,
        uuid: row.uuid,
        data: row.entry.toString('base64'),
      })
    )

  const files = db
    .select()
    .from(sessionFiles)
    .where(
      and(
        eq(sessionFiles.provider, provider),
        eq(sessionFiles.sessionId, sessionId)
      )
    )
    .orderBy(asc(sessionFiles.projectKey), asc(sessionFiles.path))
    .all()
    .map(row =>
      lineOf({
        kind: 'file',
        projectKey: row.projectKey,
        path: row.path,
        data: row.data.toString('base64'),
      })
    )

  return Buffer.from([...entries, ...files].join(''))
}
