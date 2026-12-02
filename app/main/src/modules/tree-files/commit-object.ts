import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {deflateSync} from 'node:zlib'

import {IDENTITY} from './git'

export interface CommitTime {
  seconds: number
  /** East of UTC, as `Date` gives it negated. */
  offsetMinutes: number
}

export function commitTimeOf(date: Date): CommitTime {
  return {
    seconds: Math.floor(date.getTime() / 1000),
    offsetMinutes: -date.getTimezoneOffset(),
  }
}

function zone(offsetMinutes: number) {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const minutes = Math.abs(offsetMinutes)
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0')

  return `${sign}${hours}${String(minutes % 60).padStart(2, '0')}`
}

/**
 * What `git commit-tree <tree> -m <message>` writes, written without a git
 * process, which costs ~70 ms on Windows (#351). `update-ref` checks it is
 * there before naming it.
 */
export function writeCommit(
  store: string,
  {tree, message}: {tree: string; message: string},
  time = commitTimeOf(new Date())
): string {
  const who = `${IDENTITY.name} <${IDENTITY.email}> ${time.seconds} ${zone(time.offsetMinutes)}`

  const body = Buffer.from(
    `tree ${tree}\nauthor ${who}\ncommitter ${who}\n\n${message}\n`
  )

  const object = Buffer.concat([Buffer.from(`commit ${body.length}\0`), body])

  // A SHA-256 store names a tree in 64 digits.
  const id = createHash(tree.length === 64 ? 'sha256' : 'sha1')
    .update(object)
    .digest('hex')

  const folder = path.join(store, 'objects', id.slice(0, 2))
  const file = path.join(folder, id.slice(2))

  if (fs.existsSync(file)) return id

  fs.mkdirSync(folder, {recursive: true})
  // Git's own prefix, so `git gc` clears one the app quit before renaming.
  const temporary = path.join(folder, `tmp_obj_${randomUUID()}`)
  fs.writeFileSync(temporary, deflateSync(object), {mode: 0o444})

  try {
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, {force: true})

    if (!fs.existsSync(file)) throw error
  }

  return id
}
