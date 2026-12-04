import type {Checkout, Git} from './git'

import {MIB} from '@uz/contract/sizes'
import {execFile} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {promisify} from 'node:util'

const run = promisify(execFile)

/** Git copes badly with files this large (ADR 0010). */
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

export function mayBePointer(size: number) {
  return size === POINTER_BYTES
}

/** The Tree's own copy of a version, read-only, named by its hash. */
export function largeFileIn(store: string, hash: string) {
  return path.join(store, 'uz-large-files', hash)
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

/**
 * Never a link, whose edits would change the version kept. Node never clones
 * on macOS; `cp -c` copies in full where it can't clone.
 */
export async function cloneOrCopy(from: string, to: string) {
  if (process.platform === 'darwin') {
    await run('/bin/cp', ['-c', from, to])

    return
  }

  await fs.promises.copyFile(from, to, fs.constants.COPYFILE_FICLONE)
}

/**
 * The large files among `blobs`. Text output can't be cut by byte counts, so
 * each blob's header is found by its name.
 */
export async function pointersAmong(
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

/**
 * Hashes by size and modified time, so an unchanged file isn't read again
 * (ADR 0010). Keyed by the file itself, not its path.
 */
const hashed = new Map<string, string>()

function statKey(stat: fs.Stats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':')
}

async function hashOf(file: string) {
  const hash = createHash('sha256')

  for await (const chunk of fs.createReadStream(file)) {
    if (Buffer.isBuffer(chunk)) hash.update(chunk)
  }

  return hash.digest('hex')
}

/** The copy is hashed, not the file, which the AI may still be writing. */
async function keepCopyOf(store: string, file: string) {
  const folder = path.dirname(largeFileIn(store, '0'))
  fs.mkdirSync(folder, {recursive: true, mode: 0o700})
  const part = path.join(folder, `.${randomUUID()}.part`)

  try {
    await cloneOrCopy(file, part)
    const hash = await hashOf(part)
    const kept = largeFileIn(store, hash)

    if (!fs.existsSync(kept)) {
      fs.chmodSync(part, 0o444)
      fs.renameSync(part, kept)
    }

    return hash
  } finally {
    fs.rmSync(part, {force: true})
  }
}

async function keep(store: string, file: string, stat: fs.Stats) {
  const key = statKey(stat)
  const known = hashed.get(key)

  if (known !== undefined && fs.existsSync(largeFileIn(store, known))) {
    return known
  }

  const before = await hashOf(file)

  const hash = fs.existsSync(largeFileIn(store, before))
    ? before
    : await keepCopyOf(store, file)

  hashed.set(key, hash)

  return hash
}

function modeOf(stat: fs.Stats) {
  // oxlint-disable-next-line no-bitwise -- the mode's execute bits
  const program = process.platform !== 'win32' && (stat.mode & 0o111) !== 0

  return program ? '100755' : '100644'
}

interface Staged extends LargeFile {
  path: string
  mode: string
}

async function largeAmong(store: string, folder: string, paths: string[]) {
  const staged: Staged[] = []

  for (const filePath of paths) {
    const file = path.join(folder, ...filePath.split('/'))
    const stat = fs.lstatSync(file, {throwIfNoEntry: false})

    if (stat?.isFile() && stat.size >= LARGE_FILE_BYTES) {
      staged.push({
        path: filePath,
        mode: modeOf(stat),
        size: stat.size,
        hash: await keep(store, file, stat),
      })
    }
  }

  return staged
}

function nulSeparated(entries: string[]) {
  return entries.map(entry => `${entry}\0`).join('')
}

async function stagePointers(
  git: Git,
  target: Parameters<Git>[0],
  staged: Staged[]
) {
  const entries: string[] = []

  for (const file of staged) {
    const blob = await git(
      target,
      ['hash-object', '-w', '--stdin'],
      pointerOf(file)
    )

    entries.push(`${file.mode} ${blob.trim()}\t${file.path}`)
  }

  await git(
    target,
    ['update-index', '-z', '--add', '--index-info'],
    nulSeparated(entries)
  )
}

/**
 * `git add --all`, but a file of 100 MB or more goes into the Tree's
 * large-file folder and the index holds a pointer to it. Its pointer never
 * matches it on disk, so git lists it as changed every time and the hash
 * check above keeps that cheap.
 */
export async function addAll(git: Git, store: string, checkout: Checkout) {
  const target = {store, checkout}

  const changed = await git(target, [
    'ls-files',
    '-z',
    '--modified',
    '--others',
    '--exclude-standard',
  ])

  const staged = await largeAmong(
    store,
    checkout.folder,
    changed.split('\0').filter(entry => entry !== '' && !entry.endsWith('/'))
  )

  await git(
    target,
    ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
    nulSeparated(['.', ...staged.map(file => `:(exclude,literal)${file.path}`)])
  )

  if (staged.length > 0) await stagePointers(git, target, staged)
}

/** `<mode> blob <object> <size>\t<path>`, the size padded with spaces. */
const TREE_ENTRY = /^(\d+) blob ([\da-f]+) +(\d+)\t(.+)$/su

const LINK_MODE = '120000'

/**
 * After git writes a Snapshot into `folder`, each large file there is its
 * pointer; this puts the version itself in its place.
 */
export async function placeLargeFiles(
  git: Git,
  {store, folder}: {store: string; folder: string},
  commit: string
) {
  const listed = await git({store}, ['ls-tree', '-r', '-z', '--long', commit])

  const candidates = listed.split('\0').flatMap(line => {
    const [, mode, blob, size, filePath] = TREE_ENTRY.exec(line) ?? []

    return mode &&
      mode !== LINK_MODE &&
      blob &&
      filePath &&
      mayBePointer(Number(size))
      ? [{blob, path: filePath, mode}]
      : []
  })

  const pointers = await pointersAmong(
    git,
    store,
    candidates.map(({blob}) => blob)
  )

  for (const {blob, path: filePath, mode} of candidates) {
    const large = pointers.get(blob)

    if (large) await place(store, large, {folder, filePath, mode})
  }
}

async function place(
  store: string,
  {hash}: LargeFile,
  {folder, filePath, mode}: {folder: string; filePath: string; mode: string}
) {
  const file = path.join(folder, ...filePath.split('/'))

  if (!mayBePointer(fs.lstatSync(file).size)) return

  const part = `${file}.${randomUUID()}.part`

  try {
    await cloneOrCopy(largeFileIn(store, hash), part)
    fs.chmodSync(part, mode === '100755' ? 0o755 : 0o644)
    fs.renameSync(part, file)
  } finally {
    fs.rmSync(part, {force: true})
  }

  hashed.set(statKey(fs.statSync(file)), hash)
}
