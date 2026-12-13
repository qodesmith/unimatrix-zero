import type {Database} from '#modules/database/main'
import type {ArchivedTree} from './format'
import type {ArchiveEntry} from './zip'
import type {ArchiveContents} from '@uz/contract/archives'

import {originalPath, shrunkPath} from '#modules/attachments/main'
import {sessionKey, sessionSizes} from '#modules/sessions/main'
import {treeFoldersOf} from '#modules/tree-files/main'
import fs from 'node:fs/promises'
import path from 'node:path'
import {Readable} from 'node:stream'

import {treeDocument} from './document'
import {ARCHIVE_PATHS, SHA256} from './format'
import {sessionLines} from './sessions'
import {fileEntry, jsonEntry, sizeOfEntries} from './zip'

export interface PlanDeps {
  db: Database
  userData: string
  attachmentsDir: string
}

async function sizeOf(file: string) {
  const stats = await fs.lstat(file).catch(() => null)

  return stats?.isFile() ? stats.size : null
}

/** File sizes, as an Archive holds them; never follows a link. */
async function bytesIn(folder: string): Promise<number> {
  const entries = await fs
    .readdir(folder, {recursive: true, withFileTypes: true})
    .catch(() => [])

  const sizes = await Promise.all(
    entries
      .filter(entry => entry.isFile())
      .map(async entry => sizeOf(path.join(entry.parentPath, entry.name)))
  )

  return sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
}

/** The large-file folder holds each file under its hash (ADR 0010). */
async function largeFileEntries(userData: string, treeId: string) {
  const {largeFiles} = treeFoldersOf(userData, treeId)
  const names = await fs.readdir(largeFiles).catch(() => [])
  const entries: ArchiveEntry[] = []

  for (const name of names.filter(found => SHA256.test(found))) {
    const file = path.join(largeFiles, name)
    const size = await sizeOf(file)

    if (size !== null) {
      entries.push(fileEntry(ARCHIVE_PATHS.largeFile(treeId, name), file, size))
    }
  }

  return entries
}

/** Any of its names will do: they hold the same bytes. */
async function originalEntry(dir: string, sha256: string, names: string[]) {
  for (const name of names) {
    const file = originalPath(dir, sha256, name)
    const size = await sizeOf(file)

    if (size !== null) {
      return fileEntry(ARCHIVE_PATHS.attachment(sha256), file, size)
    }
  }

  return null
}

/**
 * Each attachment once by hash, with every shrunk copy. Extractions stay out:
 * Restore rebuilds them from the originals. One gone from disk is left out,
 * and the manifest's file list shows it.
 */
async function attachmentEntries(dir: string, documents: ArchivedTree[]) {
  const names = new Map<string, string[]>()
  const shrunk = new Map<string, ArchiveEntry>()
  const entries: ArchiveEntry[] = []

  for (const attachment of documents.flatMap(({attachments}) => attachments)) {
    if (attachment.sha256 !== null) {
      const known = names.get(attachment.sha256) ?? []
      names.set(attachment.sha256, [...known, attachment.name])
    }

    const copy = attachment.shrunk

    if (copy && !shrunk.has(copy.sha256)) {
      const file = shrunkPath(dir, copy.sha256, copy.mediaType)
      const size = await sizeOf(file)
      const archived = ARCHIVE_PATHS.shrunk(copy.sha256, copy.mediaType)

      if (size !== null)
        shrunk.set(copy.sha256, fileEntry(archived, file, size))
    }
  }

  for (const [sha256, known] of names) {
    const entry = await originalEntry(dir, sha256, known)

    if (entry) entries.push(entry)
  }

  return [...entries, ...shrunk.values()]
}

function uniqueSessions(documents: ArchivedTree[]) {
  const sessions = new Map<string, ArchivedTree['sessions'][number]>()

  for (const session of documents.flatMap(document => document.sessions)) {
    sessions.set(sessionKey(session.provider, session.sessionId), session)
  }

  return sessions
}

function sessionEntries(db: Database, documents: ArchivedTree[]) {
  return [...uniqueSessions(documents).values()].map(
    (session): ArchiveEntry => ({
      path: ARCHIVE_PATHS.session(session.provider, session.sessionId),
      compress: true,
      open: () => Readable.from([sessionLines(db, session)]),
    })
  )
}

/** Session bytes travel as base64. */
function base64Length(bytes: number) {
  return Math.ceil(bytes / 3) * 4
}

function sessionBytes(db: Database, documents: ArchivedTree[]) {
  const sizes = sessionSizes(db)

  return [...uniqueSessions(documents).keys()].reduce(
    (sum, key) => sum + base64Length(sizes.get(key) ?? 0),
    0
  )
}

/**
 * The Trees' documents and every file they need, but the bundles, which
 * `bundleStore` writes only when the Archive is saved.
 */
export async function planTrees(
  {db, userData, attachmentsDir}: PlanDeps,
  treeIds: string[]
) {
  const documents = treeIds.flatMap(treeId => treeDocument(db, treeId) ?? [])
  const largeFiles: ArchiveEntry[] = []

  for (const {id} of documents) {
    largeFiles.push(...(await largeFileEntries(userData, id)))
  }

  const documentEntries = documents.map(document =>
    jsonEntry(ARCHIVE_PATHS.tree(document.id), document)
  )

  const attachments = await attachmentEntries(attachmentsDir, documents)

  const stores = await Promise.all(
    documents.map(async ({id}) =>
      bytesIn(path.join(treeFoldersOf(userData, id).store, 'objects'))
    )
  )

  const storeBytes = stores.reduce((sum, n) => sum + n, 0)

  const parts: Omit<ArchiveContents['parts'], 'appData'> = {
    turns: sizeOfEntries(documentEntries),
    attachments: sizeOfEntries(attachments),
    treeFiles: sizeOfEntries(largeFiles) + storeBytes,
    providerSessions: sessionBytes(db, documents),
  }

  return {
    documents,
    entries: [
      ...documentEntries,
      ...largeFiles,
      ...attachments,
      ...sessionEntries(db, documents),
    ],
    parts,
    storeBytes,
  }
}
