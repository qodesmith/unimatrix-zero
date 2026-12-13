import type {Database} from '#modules/database/main'
import type {
  SessionEntry,
  SessionFile,
  SessionFolder,
  SessionKey,
  SessionStoreRequest,
  SessionStoreValue,
} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {SessionEntrySchema} from '@uz/contract/host'
import {and, asc, eq, isNotNull, lte, max} from 'drizzle-orm'

export {
  deleteUnreferencedSessions,
  sessionKey,
  sessionReferences,
  type KeptSession,
  sessionSizes,
} from './references'

const {sessionEntries, sessionFiles} = schema

function encode(entry: SessionEntry) {
  return Buffer.from(JSON.stringify(entry))
}

function decode(blob: Uint8Array): SessionEntry {
  return SessionEntrySchema.parse(JSON.parse(Buffer.from(blob).toString()))
}

function inFolder(
  table: typeof sessionEntries | typeof sessionFiles,
  provider: ProviderId,
  {projectKey, sessionId}: SessionFolder
) {
  return and(
    eq(table.provider, provider),
    eq(table.projectKey, projectKey),
    eq(table.sessionId, sessionId)
  )
}

function whereKey(provider: ProviderId, key: SessionKey) {
  return and(
    inFolder(sessionEntries, provider, key),
    eq(sessionEntries.subpath, key.subpath ?? '')
  )
}

export function deleteSessionFiles(
  tx: Pick<Database, 'delete'>,
  provider: ProviderId,
  sessionId: string
) {
  tx.delete(sessionFiles)
    .where(
      and(
        eq(sessionFiles.provider, provider),
        eq(sessionFiles.sessionId, sessionId)
      )
    )
    .run()
}

export function positionOf(db: Database, sessionId: string, uuid: string) {
  const entry = db
    .select({position: sessionEntries.position})
    .from(sessionEntries)
    .where(
      and(
        eq(sessionEntries.sessionId, sessionId),
        eq(sessionEntries.subpath, ''),
        eq(sessionEntries.uuid, uuid)
      )
    )
    .get()

  return entry?.position ?? null
}

/**
 * `onAppended` runs in the transaction that stores the entries: if it throws,
 * they aren't stored.
 */
export function createSessions(
  db: Database,
  onAppended: (provider: ProviderId, sessionId: string, uuids: string[]) => void
) {
  function append(
    provider: ProviderId,
    key: SessionKey,
    entries: SessionEntry[]
  ) {
    db.transaction(tx => {
      const last = tx
        .select({position: max(sessionEntries.position)})
        .from(sessionEntries)
        .where(whereKey(provider, key))
        .get()

      let position = (last?.position ?? -1) + 1
      const uuids: string[] = []

      for (const entry of entries) {
        const inserted = tx
          .insert(sessionEntries)
          .values({
            provider,
            projectKey: key.projectKey,
            sessionId: key.sessionId,
            subpath: key.subpath ?? '',
            position,
            uuid: entry.uuid ?? null,
            entry: encode(entry),
          })
          .onConflictDoNothing()
          .returning({id: sessionEntries.id})
          .get()

        if (!inserted) continue

        position += 1

        if (entry.uuid !== undefined) uuids.push(entry.uuid)
      }

      if (key.subpath !== undefined) return

      onAppended(provider, key.sessionId, uuids)
    })
  }

  function upTo(provider: ProviderId, key: SessionKey, through: string) {
    const last = db
      .select({position: sessionEntries.position})
      .from(sessionEntries)
      .where(and(whereKey(provider, key), eq(sessionEntries.uuid, through)))
      .get()

    if (!last) throw new Error('The session holds no entry to end at.')

    return and(
      lte(sessionEntries.position, last.position),
      isNotNull(sessionEntries.uuid)
    )
  }

  /**
   * `through` gives the session as of that entry, minus entries with no `uuid`:
   * one can point Claude at a later entry.
   */
  function load(
    provider: ProviderId,
    key: SessionKey,
    through?: string
  ): SessionEntry[] | null {
    const rows = db
      .select({entry: sessionEntries.entry})
      .from(sessionEntries)
      .where(
        and(
          whereKey(provider, key),
          through === undefined ? undefined : upTo(provider, key, through)
        )
      )
      .orderBy(asc(sessionEntries.position))
      .all()

    return rows.length > 0 ? rows.map(row => decode(row.entry)) : null
  }

  function listSubkeys(
    provider: ProviderId,
    projectKey: string,
    sessionId: string
  ) {
    return db
      .selectDistinct({subpath: sessionEntries.subpath})
      .from(sessionEntries)
      .where(inFolder(sessionEntries, provider, {projectKey, sessionId}))
      .all()
      .map(row => row.subpath)
      .filter(subpath => subpath !== '')
  }

  function saveFiles(
    provider: ProviderId,
    projectKey: string,
    sessionId: string,
    files: SessionFile[]
  ) {
    db.transaction(tx => {
      for (const file of files) {
        const data = Buffer.from(file.base64, 'base64')

        tx.insert(sessionFiles)
          .values({provider, projectKey, sessionId, path: file.path, data})
          .onConflictDoUpdate({
            target: [
              sessionFiles.provider,
              sessionFiles.projectKey,
              sessionFiles.sessionId,
              sessionFiles.path,
            ],
            set: {data},
          })
          .run()
      }
    })
  }

  function loadFiles(
    provider: ProviderId,
    projectKey: string,
    sessionId: string
  ): SessionFile[] {
    return db
      .select({path: sessionFiles.path, data: sessionFiles.data})
      .from(sessionFiles)
      .where(inFolder(sessionFiles, provider, {projectKey, sessionId}))
      .orderBy(asc(sessionFiles.path))
      .all()
      .map(row => ({
        path: row.path,
        base64: Buffer.from(row.data).toString('base64'),
      }))
  }

  function handle(
    provider: ProviderId,
    request: SessionStoreRequest
  ): SessionStoreValue {
    switch (request.op) {
      case 'append':
        append(provider, request.key, request.entries)

        return null
      case 'load':
        return load(provider, request.key, request.through)
      case 'list-subkeys':
        return listSubkeys(provider, request.projectKey, request.sessionId)
      case 'save-files':
        saveFiles(
          provider,
          request.projectKey,
          request.sessionId,
          request.files
        )

        return null
      case 'load-files':
        return loadFiles(provider, request.projectKey, request.sessionId)
      default:
        throw new Error('Unknown session store request.')
    }
  }

  return {handle}
}
