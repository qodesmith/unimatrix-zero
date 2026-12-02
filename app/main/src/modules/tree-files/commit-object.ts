import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {deflateSync} from 'node:zlib'

import {IDENTITY} from './git'

function zone(date: Date) {
  // `Date` gives the offset west of UTC; git writes it east.
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes < 0 ? '-' : '+'
  const minutes = Math.abs(offsetMinutes)
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0')

  return `${sign}${hours}${String(minutes % 60).padStart(2, '0')}`
}

/**
 * What `git commit-tree <tree> -m <message>` writes, without a git process
 * (ADR 0030). `update-ref` checks it is there before naming it.
 */
export function writeCommit(
  store: string,
  {tree, message}: {tree: string; message: string},
  now = new Date()
): string {
  const seconds = Math.floor(now.getTime() / 1000)
  const who = `${IDENTITY.name} <${IDENTITY.email}> ${seconds} ${zone(now)}`

  // Git ends a non-empty message with one newline, unless it has one.
  const ending = message === '' || message.endsWith('\n') ? '' : '\n'

  const body = Buffer.from(
    `tree ${tree}\nauthor ${who}\ncommitter ${who}\n\n${message}${ending}`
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
  // Read-only only once in place: Windows won't delete a read-only file.
  fs.writeFileSync(temporary, deflateSync(object))

  try {
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, {force: true})

    if (!fs.existsSync(file)) throw error

    return id
  }

  fs.chmodSync(file, 0o444)

  return id
}
