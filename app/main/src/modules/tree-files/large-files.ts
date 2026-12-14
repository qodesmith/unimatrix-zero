import type {Checkout, Git} from './git'

import {MIB} from '@uz/contract/sizes'
import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {cloneOrCopy, hasExecuteBit} from './location'
import {PROGRAM_MODE, isLinkMode} from './preview'

const LARGE_FILE_BYTES = 100 * MIB

export interface LargeFile {
  hash: string
  size: number
}

const SIZE_DIGITS = 16

const POINTER =
  /^Unimatrix Zero large file\nsha256 (?<hash>[\da-f]{64})\nsize (?<size>\d{16})\n$/u

/** Every pointer is as long as every other, so a size alone finds them. */
function pointerOf({hash, size}: LargeFile) {
  return `Unimatrix Zero large file\nsha256 ${hash}\nsize ${String(size).padStart(SIZE_DIGITS, '0')}\n`
}

const POINTER_BYTES = pointerOf({hash: '0'.repeat(64), size: 0}).length

function parsePointer(text: string): LargeFile | null {
  const {hash, size} = POINTER.exec(text)?.groups ?? {}

  return hash && size ? {hash, size: Number(size)} : null
}

function mayBePointer(size: number) {
  return size === POINTER_BYTES
}

export function largeFilesOf(store: string) {
  return path.join(
    path.dirname(store),
    `${path.basename(store, '.git')}.large-files`
  )
}

const HASH = /^[\da-f]{64}$/u

/** A copy still being written has a temporary name, not its hash. */
export function isStoredLargeFile(name: string) {
  return HASH.test(name)
}

/** Read-only, named by its hash, in a folder beside the store (ADR 0010). */
export function largeFileIn(store: string, hash: string) {
  return path.join(largeFilesOf(store), hash)
}

export async function startOfFile(file: string, bytes: number) {
  const handle = await fs.promises.open(file, 'r')

  try {
    const start = Buffer.alloc(bytes)
    const {bytesRead} = await handle.read(start, 0, bytes, 0)

    return start.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Text output can't be cut by byte count, so each header is found by name. */
async function pointersAmong(
  git: Git,
  store: string,
  blobs: string[]
): Promise<Map<string, LargeFile>> {
  const found = new Map<string, LargeFile>()

  if (blobs.length === 0) return found

  const output = await git(
    {store},
    ['cat-file', '--batch'],
    blobs.map(blob => `${blob}\n`).join('')
  )

  let at = 0

  for (const blob of blobs) {
    const header = `${blob} blob ${String(POINTER_BYTES)}\n`
    const start = output.indexOf(header, at)

    if (start === -1) continue

    at = start + header.length
    const large = parsePointer(output.slice(at, at + POINTER_BYTES))

    if (large) found.set(blob, large)
  }

  return found
}

/** The hashes of the large files these objects' pointers name. */
export async function largeFilesAmong(
  git: Git,
  store: string,
  objects: string[]
) {
  const asked = [...new Set(objects)].filter(object => object !== '')

  if (asked.length === 0) return new Set<string>()

  const output = await git(
    {store},
    ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
    asked.map(object => `${object}\n`).join('')
  )

  const blobs = output.split('\n').flatMap(line => {
    const [object, type, size] = line.split(' ')

    return object && type === 'blob' && mayBePointer(Number(size))
      ? [object]
      : []
  })

  const pointers = await pointersAmong(git, store, blobs)

  return new Set([...pointers.values()].map(({hash}) => hash))
}

/** Each blob's size, a large file's its own and not its pointer's. */
export async function sizesOf(git: Git, store: string, blobs: string[]) {
  if (blobs.length === 0) return new Map<string, number>()

  const output = await git(
    {store},
    ['cat-file', '--batch-check=%(objectsize)'],
    blobs.map(blob => `${blob}\n`).join('')
  )

  const lines = output.split('\n')
  const sizes = new Map(blobs.map((blob, at) => [blob, Number(lines[at])]))

  const large = await pointersAmong(
    git,
    store,
    blobs.filter(blob => mayBePointer(sizes.get(blob) ?? 0))
  )

  for (const [blob, {size}] of large) sizes.set(blob, size)

  return sizes
}

export interface Entry {
  mode: string
  blob: string
  size: number
  largeHash: string | null
}

const LONG_ENTRY = /^(\d+) blob ([\da-f]+) +(\d+)\t(.+)$/su

/** A large file's size is its own, not its pointer's. */
export async function entriesOf(
  git: Git,
  store: string,
  commit: string | null
) {
  if (commit === null) return new Map<string, Entry>()

  const output = await git({store}, ['ls-tree', '-r', '-z', '--long', commit])

  const entries = new Map(
    output.split('\0').flatMap(line => {
      const [, mode, blob, size, filePath] = LONG_ENTRY.exec(line) ?? []

      return mode && blob && size && filePath
        ? [
            [
              filePath,
              {mode, blob, size: Number(size), largeHash: null},
            ] as const,
          ]
        : []
    })
  )

  return withLargeFiles(git, store, entries)
}

async function withLargeFiles(
  git: Git,
  store: string,
  entries: Map<string, Entry>
) {
  const pointers = await pointersAmong(git, store, [
    ...new Set(
      [...entries.values()].flatMap(({blob, size}) =>
        mayBePointer(size) ? [blob] : []
      )
    ),
  ])

  for (const entry of entries.values()) {
    const large = pointers.get(entry.blob)

    if (large) Object.assign(entry, {size: large.size, largeHash: large.hash})
  }

  return entries
}

/** Keyed by the file itself, not its path (ADR 0010). */
const hashed = new Map<string, string>()

function statKey(stat: fs.BigIntStats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs].join(':')
}

async function hashOf(file: string) {
  const hash = createHash('sha256')

  for await (const chunk of fs.createReadStream(file)) {
    if (Buffer.isBuffer(chunk)) hash.update(chunk)
  }

  return hash.digest('hex')
}

/** The copy is hashed, not the file, which the AI may still be writing. */
async function keepCopyOf(store: string, file: string): Promise<LargeFile> {
  const folder = largeFilesOf(store)
  fs.mkdirSync(folder, {recursive: true, mode: 0o700})
  const part = path.join(folder, `.${randomUUID()}.part`)

  try {
    await cloneOrCopy(file, part)
    const hash = await hashOf(part)
    const {size} = fs.statSync(part)
    const kept = largeFileIn(store, hash)

    if (!fs.existsSync(kept)) {
      fs.chmodSync(part, 0o444)
      fs.renameSync(part, kept)
    }

    return {hash, size}
  } finally {
    fs.rmSync(part, {force: true})
  }
}

/**
 * Only a Snapshot keeps the file: the live file tree stages a file the AI may
 * still be writing.
 */
async function hashFor(
  store: string,
  {file, stat}: {file: string; stat: fs.BigIntStats},
  keep: boolean
): Promise<LargeFile> {
  const key = statKey(stat)
  const hash = hashed.get(key) ?? (await hashOf(file))
  hashed.set(key, hash)

  if (!keep || fs.existsSync(largeFileIn(store, hash))) {
    return {hash, size: Number(stat.size)}
  }

  return keepCopyOf(store, file)
}

function modeOf(stat: fs.BigIntStats) {
  return hasExecuteBit(stat) ? PROGRAM_MODE : '100644'
}

interface Staged extends LargeFile {
  path: string
  mode: string
}

async function largeAmong(
  store: string,
  folder: string,
  {paths, keep}: {paths: string[]; keep: boolean}
) {
  const staged: Staged[] = []

  for (const filePath of paths) {
    const file = path.join(folder, ...filePath.split('/'))
    const stat = fs.lstatSync(file, {bigint: true, throwIfNoEntry: false})

    if (stat?.isFile() && stat.size >= LARGE_FILE_BYTES) {
      staged.push({
        path: filePath,
        mode: modeOf(stat),
        ...(await hashFor(store, {file, stat}, keep)),
      })
    }
  }

  return staged
}

function nulSeparated(entries: string[]) {
  return entries.map(entry => `${entry}\0`).join('')
}

const pointerBlobs = new Map<string, string>()

async function pointerBlobOf(
  git: Git,
  target: {store: string; checkout: Checkout},
  file: LargeFile
) {
  const pointer = pointerOf(file)
  const key = `${target.store}\0${pointer}`
  const known = pointerBlobs.get(key)

  if (known) return known

  const blob = await git(target, ['hash-object', '-w', '--stdin'], pointer)

  pointerBlobs.set(key, blob.trim())

  return blob.trim()
}

async function stagePointers(
  git: Git,
  target: {store: string; checkout: Checkout},
  staged: Staged[]
) {
  const entries: string[] = []

  for (const file of staged) {
    entries.push(
      `${file.mode} ${await pointerBlobOf(git, target, file)}\t${file.path}`
    )
  }

  await git(
    target,
    ['update-index', '-z', '--add', '--index-info'],
    nulSeparated(entries)
  )
}

/**
 * `git add --all`, but the index holds a pointer for a file of 100 MB or
 * more, which git then lists as changed every time.
 */
export async function addAll(
  git: Git,
  store: string,
  checkout: Checkout,
  keep: boolean
) {
  const target = {store, checkout}

  const changed = await git(target, [
    'ls-files',
    '-z',
    '--modified',
    '--others',
    '--exclude-standard',
  ])

  const staged = await largeAmong(store, checkout.folder, {
    paths: changed
      .split('\0')
      .filter(entry => entry !== '' && !entry.endsWith('/')),
    keep,
  })

  await git(
    target,
    ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
    nulSeparated(['.', ...staged.map(file => `:(exclude,literal)${file.path}`)])
  )

  if (staged.length > 0) await stagePointers(git, target, staged)
}

/**
 * After git writes a Snapshot into `folder`, each large file there is its
 * pointer.
 */
export async function placeLargeFiles(
  git: Git,
  {store, folder}: {store: string; folder: string},
  commit: string
) {
  for (const [filePath, {mode, largeHash}] of await entriesOf(
    git,
    store,
    commit
  )) {
    if (largeHash !== null && !isLinkMode(mode)) {
      await place(store, largeHash, {folder, filePath, mode})
    }
  }
}

async function place(
  store: string,
  hash: string,
  {folder, filePath, mode}: {folder: string; filePath: string; mode: string}
) {
  const file = path.join(folder, ...filePath.split('/'))

  if (!mayBePointer(fs.lstatSync(file).size)) return

  const part = `${file}.${randomUUID()}.part`

  try {
    await cloneOrCopy(largeFileIn(store, hash), part)
    fs.chmodSync(part, mode === PROGRAM_MODE ? 0o755 : 0o644)
    fs.renameSync(part, file)
  } finally {
    fs.rmSync(part, {force: true})
  }

  hashed.set(statKey(fs.lstatSync(file, {bigint: true})), hash)
}
