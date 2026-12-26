import type {Writable} from 'node:stream'

import {spawn} from 'node:child_process'
import fs from 'node:fs'

/** No stdin for the command, so it can never read the password. */
const WRAPPER = 'mark=$1; shift; printf %s "$mark" >&2; exec "$@" </dev/null'

export const SUDO = '/usr/bin/sudo'

/** Runs as root: never add a folder a user can write to. */
const SYSTEM_PATH = '/usr/sbin:/usr/bin:/sbin:/bin'

export interface AdminRun {
  args: string[]
  cwd: string
  password: string
  mark: string
  stdout: Writable
  stderr: Writable
}

export type AdminRunResult =
  | {started: true; exit: number}
  | {started: false; said: string}
  | {started: false; missing: true}
  | {started: false; failed: string}

function environment({HOME, USER, LOGNAME, LANG}: NodeJS.ProcessEnv) {
  return {PATH: SYSTEM_PATH, HOME, USER, LOGNAME, LANG}
}

/** `-k` stops `sudo` remembering, so an Allow covers only this command. */
export async function runAsAdmin(
  sudo: string,
  {args, cwd, password, mark, stdout, stderr}: AdminRun
) {
  return new Promise<AdminRunResult>(resolve => {
    const child = spawn(
      sudo,
      ['-S', '-k', '--', '/bin/sh', '-c', WRAPPER, 'uz-admin', mark, ...args],
      {
        cwd,
        env: environment(process.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }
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
    // Not `pipe`: it pauses if the client is gone, which hangs a root command.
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
