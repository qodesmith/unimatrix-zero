import type {ArchiveManifest} from './format'
import type {Readable} from 'node:stream'
import type {Entry, ZipFile} from 'yauzl'

import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import yauzl from 'yauzl'
import {z} from 'zod'

import {
  ARCHIVE_FORMAT_ID,
  ARCHIVE_FORMAT_VERSION,
  ARCHIVE_PATHS,
  ArchiveManifestSchema,
} from './format'

const NOT_AN_ARCHIVE =
  'This file isn’t an Archive Unimatrix Zero can restore. It may be damaged, or it may not be an Archive. Pick a .uzarchive file the app saved.'

const TOO_NEW =
  'This archive needs a newer version of the app. Update Unimatrix Zero, then restore it again.'

/** Holds the user's words; its cause is kept for a Report. */
export class UnreadableArchive extends Error {
  constructor(message = NOT_AN_ARCHIVE, cause?: unknown) {
    super(message, {cause})
  }
}

/** No JSON document an Archive holds comes near this. */
const MOST_DOCUMENT_BYTES = 256 * 1024 * 1024

const HeaderSchema = z.looseObject({
  id: z.literal(ARCHIVE_FORMAT_ID),
  version: z.int().positive(),
})

async function opened(file: string) {
  return new Promise<ZipFile>((resolve, reject) => {
    yauzl.open(
      file,
      {lazyEntries: true, autoClose: false, strictFileNames: true},
      (error, zip) => {
        if (error) reject(new UnreadableArchive(NOT_AN_ARCHIVE, error))
        else resolve(zip)
      }
    )
  })
}

async function entriesOf(zip: ZipFile) {
  return new Promise<Map<string, Entry>>((resolve, reject) => {
    const entries = new Map<string, Entry>()

    zip.on('entry', (entry: Entry) => {
      if (entries.has(entry.fileName) || entry.fileName.endsWith('/')) {
        reject(new UnreadableArchive())

        return
      }

      entries.set(entry.fileName, entry)
      zip.readEntry()
    })
    zip.on('end', () => resolve(entries))
    zip.on('error', error =>
      reject(new UnreadableArchive(NOT_AN_ARCHIVE, error))
    )
    zip.readEntry()
  })
}

async function streamOf(zip: ZipFile, entry: Entry) {
  return new Promise<Readable>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error) reject(new UnreadableArchive(NOT_AN_ARCHIVE, error))
      else resolve(stream)
    })
  })
}

/** Fails the stream when the bytes aren't the ones the manifest names. */
function checking(expected: {size: number; sha256: string}) {
  const hash = createHash('sha256')
  let size = 0

  return new Transform({
    transform(chunk: Buffer, _encoding, next) {
      hash.update(chunk)
      size += chunk.length
      next(null, chunk)
    },
    flush(next) {
      const same =
        size === expected.size && hash.digest('hex') === expected.sha256

      next(same ? null : new UnreadableArchive())
    },
  })
}

async function bytesOf(stream: Readable) {
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk)
    size += buffer.length

    if (size > MOST_DOCUMENT_BYTES) throw new UnreadableArchive()

    chunks.push(buffer)
  }

  return Buffer.concat(chunks)
}

/** A JSON document the schema refuses isn't the app's. */
export function parsedJson<Schema extends z.ZodType>(
  text: string,
  schema: Schema
): z.infer<Schema> {
  let raw: unknown

  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new UnreadableArchive(NOT_AN_ARCHIVE, error)
  }

  const result = schema.safeParse(raw)

  if (!result.success) throw new UnreadableArchive()

  return result.data
}

type Header = z.infer<typeof HeaderSchema>

/** Step `n` takes a manifest from version `n + 1` to the next. */
const UPGRADES = [
  (manifest: Header): Header => ({...manifest, version: 2, dataFolder: null}),
  /** Its Trees' own Permission modes and grants default in `ArchivedTreeSchema`. */
  (manifest: Header): Header => ({...manifest, version: 3}),
]

/** An older Archive is brought up to this app's version, one step at a time. */
function upgraded(header: Header): Header {
  if (header.version > ARCHIVE_FORMAT_VERSION) {
    throw new UnreadableArchive(TOO_NEW)
  }

  let manifest = header

  while (manifest.version < ARCHIVE_FORMAT_VERSION) {
    const step = UPGRADES[manifest.version - 1]

    if (!step) throw new UnreadableArchive()

    manifest = step(manifest)
  }

  return manifest
}

function manifestOf(bytes: Buffer): ArchiveManifest {
  const manifest = ArchiveManifestSchema.safeParse(
    upgraded(parsedJson(bytes.toString('utf8'), HeaderSchema))
  )

  if (!manifest.success) throw new UnreadableArchive()

  return manifest.data
}

/** Every entry is the manifest or a file it names, at the size it names. */
function checkListed(manifest: ArchiveManifest, entries: Map<string, Entry>) {
  const listed = new Set(manifest.files.map(({path}) => path))

  const extra = [...entries.keys()].some(
    name => name !== ARCHIVE_PATHS.manifest && !listed.has(name)
  )

  const mismatched = manifest.files.some(
    ({path, size}) => entries.get(path)?.uncompressedSize !== size
  )

  if (extra || mismatched || listed.size !== manifest.files.length) {
    throw new UnreadableArchive()
  }
}

export type ArchiveReader = Awaited<ReturnType<typeof readArchive>>

/**
 * Opens an Archive and checks its manifest against every entry. Each file is
 * checked against its size and SHA-256 as it is read.
 */
export async function readArchive(file: string) {
  const zip = await opened(file)

  try {
    const entries = await entriesOf(zip)
    const manifestEntry = entries.get(ARCHIVE_PATHS.manifest)

    if (!manifestEntry) throw new UnreadableArchive()

    const manifest = manifestOf(
      await bytesOf(await streamOf(zip, manifestEntry))
    )

    checkListed(manifest, entries)

    const files = new Map(manifest.files.map(listed => [listed.path, listed]))

    async function open(path: string) {
      const listed = files.get(path)
      const entry = entries.get(path)

      if (!listed || !entry) throw new UnreadableArchive()

      return (await streamOf(zip, entry)).pipe(checking(listed))
    }

    return {
      manifest,

      has: (path: string) => files.has(path),

      sizeOf: (path: string) => files.get(path)?.size ?? 0,

      /** Null when the Archive has no such file. */
      async json<Schema extends z.ZodType>(path: string, schema: Schema) {
        if (!files.has(path)) return null

        return parsedJson(
          (await bytesOf(await open(path))).toString('utf8'),
          schema
        )
      },

      async lines(path: string) {
        return (await bytesOf(await open(path)))
          .toString('utf8')
          .split('\n')
          .filter(line => line !== '')
      },

      /** Writes beside `target` first, so a failed check leaves nothing. */
      async extract(path: string, target: string) {
        const part = `${target}.part`

        try {
          await pipeline(
            await open(path),
            fs.createWriteStream(part, {flags: 'wx'})
          )
          await fs.promises.rename(part, target)
        } finally {
          await fs.promises.rm(part, {force: true})
        }
      },

      close: () => zip.close(),
    }
  } catch (error) {
    zip.close()

    throw error
  }
}
