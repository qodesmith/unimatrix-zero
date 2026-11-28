import type {Writable} from 'node:stream'

import {spawn} from 'node:child_process'
import fs from 'node:fs'

/**
 * Run as root, once `sudo` has taken the password. It prints the mark, so the
 * app can tell `sudo`'s own lines from the command's, and gives the command no
 * input, so nothing the AI names can ever read the password off `sudo`'s
 * stdin (ADR 0029).
 */
const WRAPPER = 'mark=$1; shift; printf %s "$mark" >&2; exec "$@" </dev/null'

export const SUDO = '/usr/bin/sudo'

/** No folder a user can write to: the card names a program, not its path. */
const SYSTEM_PATH = '/usr/sbin:/usr/bin:/sbin:/bin'

export interface AdminRun {
  args: string[]
  cwd: string
  password: string
  /** Random, so the command can't print it first. */
  mark: string
  stdout: Writable
  stderr: Writable
}

export type AdminRunResult =
  | {started: true; exit: number}
  /** What `sudo` printed before it gave up. */
  | {started: false; said: string}
  | {started: false; missing: true}
  /** Why `sudo` couldn't start, such as `ENOENT` for a folder that's gone. */
  | {started: false; failed: string}

function environment({HOME, USER, LOGNAME, LANG}: NodeJS.ProcessEnv) {
  return {PATH: SYSTEM_PATH, HOME, USER, LOGNAME, LANG}
}

/**
 * `-k` makes `sudo` ask every time and remember nothing after, so an Allow
 * covers this one command. The password is the only thing ever written to
 * `sudo`'s stdin.
 */
export async function runAsAdmin(
  sudo: string,
  {args, cwd, password, mark, stdout, stderr}: AdminRun
) {
  return new Promise<AdminRunResult>(resolve => {
    const child = spawn(
      sudo,
      ['-S', '-k', '--', '/bin/sh', '-c', WRAPPER, 'uz-admin', mark, ...args],
      {cwd, env: environment(process.env), stdio: ['pipe', 'pipe', 'pipe']}
    )

    let before = Buffer.alloc(0)
    let started = false

    child.on('error', (error: NodeJS.ErrnoException) => {
      resolve(
        fs.existsSync(sudo)
          ? {started: false, failed: error.code ?? error.message}
          : {started: false, missing: true}
      )
    })

    child.stdin.on('error', () => {
      // `sudo` may end without reading: its exit says what happened.
    })
    child.stdin.end(`${password}\n`)
    // Not `pipe`: it pauses on a client that's gone, and a root command then
    // hangs on a full pipe (ADR 0029).
    child.stdout.on('data', (chunk: Buffer) => {
      stdout.write(chunk)
    })

    child.stderr.on('data', (chunk: Buffer) => {
      if (started) {
        stderr.write(chunk)

        return
      }

      before = Buffer.concat([before, chunk])

      const at = before.indexOf(mark)

      if (at === -1) return

      started = true
      stderr.write(before.subarray(at + mark.length))
    })

    child.on('close', code => {
      resolve(
        started
          ? {started: true, exit: code ?? 1}
          : {started: false, said: before.toString('utf8').trim()}
      )
    })
  })
}
