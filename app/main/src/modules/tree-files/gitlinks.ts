/* oxlint-disable no-bitwise -- the index file's entries hold bit fields */
import type {Checkout, Git} from './git'

import fs from 'node:fs'

const MODE_TYPE = 0o170000
const GITLINK = 0o160000
const FIXED_FIELDS = 40
const EXTENDED = 0x4000
const NAME_LENGTH = 0x0fff
const STRICT_UTF8 = new TextDecoder('utf-8', {fatal: true})

/** Version 4 names: the bytes of the last name to drop before the suffix. */
function varint(data: Buffer, start: number) {
  let at = start
  let byte = data.readUInt8(at++)
  let value = byte & 0x7f

  while (byte & 0x80) {
    byte = data.readUInt8(at++)
    value = ((value + 1) << 7) | (byte & 0x7f)
  }

  return {value, at}
}

/** The entry's name, and where the next entry starts. */
function nameOf(
  data: Buffer,
  {
    at,
    nameAt,
    flags,
    version,
    last,
  }: Record<'at' | 'nameAt' | 'flags' | 'version', number> & {last: Buffer}
) {
  if (version === 4) {
    const strip = varint(data, nameAt)
    const end = data.indexOf(0, strip.at)

    const name = Buffer.concat([
      last.subarray(0, last.length - strip.value),
      data.subarray(strip.at, end),
    ])

    return {name, next: end + 1}
  }

  const length =
    (flags & NAME_LENGTH) === NAME_LENGTH
      ? data.indexOf(0, nameAt) - nameAt
      : flags & NAME_LENGTH

  // Versions 2 and 3 pad each entry with 1 to 8 NULs to a multiple of 8.
  return {
    name: data.subarray(nameAt, nameAt + length),
    next: at + ((nameAt - at + length + 8) & ~7),
  }
}

/**
 * The nested repositories `git add` put in the index as one entry each, as it
 * does a folder whose own `.git` has a commit. Reads the index file itself
 * (ADR 0024).
 */
export function gitlinksIn(index: string, hashBytes: number): string[] {
  const data = fs.readFileSync(index)
  const version = data.readUInt32BE(4)

  // On a throw, the caller falls back to asking `git`.
  if (data.toString('latin1', 0, 4) !== 'DIRC' || version < 2 || version > 4) {
    throw new Error(`Unreadable index: ${index}`)
  }

  const count = data.readUInt32BE(8)
  const gitlinks: string[] = []
  let at = 12
  let last: Buffer = Buffer.alloc(0)

  for (let entry = 0; entry < count; entry++) {
    const mode = data.readUInt32BE(at + 24)
    const flags = data.readUInt16BE(at + FIXED_FIELDS + hashBytes)
    const extended = version >= 3 && flags & EXTENDED ? 2 : 0
    const nameAt = at + FIXED_FIELDS + hashBytes + 2 + extended
    const {name, next} = nameOf(data, {at, nameAt, flags, version, last})

    if ((mode & MODE_TYPE) === GITLINK) gitlinks.push(STRICT_UTF8.decode(name))

    last = name
    at = next
  }

  return gitlinks
}

/** Whether the index held any gitlink, each taken out. */
export async function takeOutGitlinks(
  git: Git,
  target: {store: string; checkout: Checkout},
  hashBytes: number
) {
  const gitlinks = gitlinksIn(target.checkout.index, hashBytes)

  if (gitlinks.length === 0) return false

  // `git rm --cached` refuses a gitlink with changes in it.
  await git(
    target,
    ['update-index', '--force-remove', '-z', '--stdin'],
    gitlinks.map(gitlink => `${gitlink}\0`).join('')
  )

  return true
}
