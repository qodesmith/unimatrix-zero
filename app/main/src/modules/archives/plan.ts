import type {ReadOnlyDatabase} from '#modules/database/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {ArchivedTree} from './format'
import type {ArchiveEntry} from './zip'
import type {ArchiveContents} from '@uz/contract/archives'

import {originalPath, shrunkPath} from '#modules/attachments/main'
import {sessionKey, sessionSizes} from '#modules/sessions/main'
import fs from 'node:fs/promises'
import {Readable} from 'node:stream'
import {z} from 'zod'

import {treeDocument} from './document'
import {ARCHIVE_PATHS} from './format'
import {sessionLines, uniqueSessions} from './sessions'
import {OwnFilesUnreadable} from './unreadable'
import {fileEntry, jsonEntry, sizeOfEntries} from './zip'

export interface PlanDeps {
  db: ReadOnlyDatabase
  attachmentsDir: string
  treeFiles: Pick<TreeFiles, 'largeFilesSize' | 'storeSize'>
}

const GoneSchema = z.object({code: z.literal('ENOENT')})

async function sizeOf(file: string) {
  try {
    const stats = await fs.lstat(file)

    return stats.isFile() ? stats.size : null
  } catch (error) {
    if (GoneSchema.safeParse(error).success) return null

    throw new OwnFilesUnreadable(error)
  }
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
 * Restore rebuilds them from the originals. One gone from disk is left out and
 * counted.
 */
async function attachmentEntries(dir: string, documents: ArchivedTree[]) {
  const names = new Map<string, string[]>()
  const shrunk = new Map<string, ArchiveEntry>()
  const entries: ArchiveEntry[] = []
  let missing = 0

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
    else missing += known.length
  }

  return {entries: [...entries, ...shrunk.values()], missing}
}

function sessionsOf(documents: ArchivedTree[]) {
  return uniqueSessions(documents.flatMap(document => document.sessions))
}

function sessionEntries(db: ReadOnlyDatabase, documents: ArchivedTree[]) {
  return sessionsOf(documents).map((session): ArchiveEntry => ({
    path: ARCHIVE_PATHS.session(session.provider, session.sessionId),
    compress: true,
    open: () => Readable.from([sessionLines(db, session)]),
  }))
}

function base64Length(bytes: number) {
  return Math.ceil(bytes / 3) * 4
}

function sessionBytes(db: ReadOnlyDatabase, documents: ArchivedTree[]) {
  const sizes = sessionSizes(db)

  return sessionsOf(documents).reduce(
    (sum, {provider, sessionId}) =>
      sum + base64Length(sizes.get(sessionKey(provider, sessionId)) ?? 0),
    0
  )
}

/**
 * The Trees' documents and every file they need, but the bundles and their
 * large files, which `bundleStore` lists only when the Archive is saved.
 */
export async function planTrees(
  {db, attachmentsDir, treeFiles}: PlanDeps,
  treeIds: string[]
) {
  const documents = treeIds.flatMap(treeId => treeDocument(db, treeId) ?? [])

  const documentEntries = documents.map(document =>
    jsonEntry(ARCHIVE_PATHS.tree(document.id), document)
  )

  const attachments = await attachmentEntries(attachmentsDir, documents)

  const sizes = await Promise.all(
    documents.map(async ({id}) => ({
      store: await treeFiles.storeSize(id),
      largeFiles: await treeFiles.largeFilesSize(id),
    }))
  )

  const storeBytes = sizes.reduce((sum, {store}) => sum + store, 0)

  const largeFileBytes = sizes.reduce(
    (sum, {largeFiles}) => sum + largeFiles,
    0
  )

  const parts: Omit<ArchiveContents['parts'], 'appData'> = {
    turns: sizeOfEntries(documentEntries),
    attachments: sizeOfEntries(attachments.entries),
    treeFiles: largeFileBytes + storeBytes,
    providerSessions: sessionBytes(db, documents),
  }

  return {
    documents,
    entries: [
      ...documentEntries,
      ...attachments.entries,
      ...sessionEntries(db, documents),
    ],
    parts,
    storeBytes,
    missingAttachments: attachments.missing,
  }
}
