import type {ArchiveDocument, ArchiveManifest} from './format'

import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {Readable, Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {ZipFile} from 'yazl'

import {ARCHIVE_PATHS} from './format'
import {OwnFilesUnreadable} from './unreadable'

export interface ArchiveEntry {
  path: string
  /**
   * Absent for a session's stream, whose length isn't known up front; yazl
   * refuses a stream of another length.
   */
  size?: number
  /** Text compresses; attachments, bundles and large files mostly don't. */
  compress: boolean
  open: () => Readable
}

type ArchivedFile = ArchiveManifest['files'][number]

function hashing(path: string, done: (file: ArchivedFile) => void) {
  const hash = createHash('sha256')
  let size = 0

  return new Transform({
    transform(chunk: Buffer, _encoding, next) {
      hash.update(chunk)
      size += chunk.length
      next(null, chunk)
    },
    flush(next) {
      done({path, size, sha256: hash.digest('hex')})
      next()
    },
  })
}

/**
 * Writes the entries in order, opening each only when its turn comes, then
 * the manifest that `manifestOf` builds from what was written.
 */
export async function writeZip(
  target: string,
  entries: ArchiveEntry[],
  manifestOf: (files: ArchivedFile[]) => ArchiveManifest
) {
  const zip = new ZipFile()
  const files: ArchivedFile[] = []

  const failed = new Promise<never>((_resolve, reject) => {
    zip.on('error', reject)
  })

  for (const entry of entries) {
    const options = {
      compress: entry.compress,
      ...(entry.size === undefined ? {} : {size: entry.size}),
    }

    zip.addReadStreamLazy(entry.path, options, callback => {
      const tap = hashing(entry.path, file => files.push(file))
      tap.on('error', error => zip.emit('error', error))

      try {
        const source = entry.open()
        source.on('error', error => tap.destroy(new OwnFilesUnreadable(error)))
        callback(null, source.pipe(tap))
      } catch (error) {
        tap.destroy(new OwnFilesUnreadable(error))
      }
    })
  }

  zip.addReadStreamLazy(ARCHIVE_PATHS.manifest, {compress: true}, callback => {
    const manifest = `${JSON.stringify(manifestOf(files), null, 2)}\n`
    callback(null, Readable.from([Buffer.from(manifest)]))
  })

  zip.end()

  await Promise.race([
    pipeline(zip.outputStream, fs.createWriteStream(target, {flags: 'wx'})),
    failed,
  ])
}

function bufferEntry(path: string, bytes: Buffer): ArchiveEntry {
  return {
    path,
    size: bytes.length,
    compress: true,
    open: () => Readable.from([bytes]),
  }
}

export function jsonEntry(path: string, document: ArchiveDocument) {
  return bufferEntry(
    path,
    Buffer.from(`${JSON.stringify(document, null, 2)}\n`)
  )
}

export function fileEntry(
  path: string,
  file: string,
  size: number
): ArchiveEntry {
  return {
    path,
    size,
    compress: false,
    open: () => fs.createReadStream(file),
  }
}

export function sizeOfEntries(entries: ArchiveEntry[]) {
  return entries.reduce((sum, {size}) => sum + (size ?? 0), 0)
}
