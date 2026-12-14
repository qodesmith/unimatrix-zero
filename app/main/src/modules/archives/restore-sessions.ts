import type {Database} from '#modules/database/main'
import type {ArchivedSession, ArchivedSessionLine, ArchivedTree} from './format'
import type {ArchiveReader} from './reader'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'

import {checkSessionLine} from './checks'
import {ARCHIVE_PATHS, ArchivedSessionLineSchema} from './format'
import {UnreadableArchive} from './reader'
import {uniqueSessions} from './sessions'

const {compactions, sessionEntries, sessionFiles} = schema

type Writer = Parameters<Parameters<Database['transaction']>[0]>[0]

export interface RestoredSession extends ArchivedSession {
  lines: ArchivedSessionLine[]
}

function lineOf(text: string, provider: string) {
  let raw: unknown

  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new UnreadableArchive(undefined, error)
  }

  const parsed = ArchivedSessionLineSchema.safeParse(raw)

  if (!parsed.success) throw new UnreadableArchive()

  checkSessionLine(parsed.data, provider)

  return parsed.data
}

/** Every session the Trees reference, read and checked before any write. */
export async function readSessions(
  reader: ArchiveReader,
  trees: ArchivedTree[]
): Promise<RestoredSession[]> {
  const sessions = uniqueSessions(trees.flatMap(tree => tree.sessions))
  const read: RestoredSession[] = []

  for (const session of sessions) {
    const archived = ARCHIVE_PATHS.session(session.provider, session.sessionId)

    if (!reader.has(archived)) continue

    const lines = (await reader.lines(archived)).map(line =>
      lineOf(line, session.provider)
    )

    read.push({...session, lines})
  }

  return read
}

function sameSession(
  table: typeof sessionEntries | typeof sessionFiles | typeof compactions,
  {provider, sessionId}: ArchivedSession
) {
  return and(eq(table.provider, provider), eq(table.sessionId, sessionId))
}

/**
 * This computer's copy of each session gives way to the archived one, so a
 * Reply the user kept doesn't land off its session's newest chain.
 */
export function replaceSessions(tx: Writer, sessions: ArchivedSession[]) {
  for (const session of sessions) {
    tx.delete(sessionEntries).where(sameSession(sessionEntries, session)).run()
    tx.delete(sessionFiles).where(sameSession(sessionFiles, session)).run()
    tx.delete(compactions).where(sameSession(compactions, session)).run()
  }
}

export function insertSessions(tx: Writer, sessions: RestoredSession[]) {
  for (const {provider, sessionId, lines} of sessions) {
    for (const line of lines) {
      const data = Buffer.from(line.data, 'base64')

      if (line.kind === 'entry') {
        tx.insert(sessionEntries)
          .values({
            provider,
            sessionId,
            projectKey: line.projectKey,
            subpath: line.subpath,
            position: line.position,
            uuid: line.uuid,
            entry: data,
          })
          .run()
      } else {
        tx.insert(sessionFiles)
          .values({
            provider,
            sessionId,
            projectKey: line.projectKey,
            path: line.path,
            data,
          })
          .run()
      }
    }
  }
}
