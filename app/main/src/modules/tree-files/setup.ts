import type {ChildProcess} from 'node:child_process'
import type {Readable} from 'node:stream'

import {execFile, spawn} from 'node:child_process'

const SETUP_TIMEOUT_MS = 10 * 60 * 1000

const OUTPUT_KEPT = 80

const OUTPUT_READ = 64 * 1024

/** A login shell, so the command finds what the user's own terminal does. */
function shellFor(platform: NodeJS.Platform, command: string) {
  if (platform === 'win32') {
    return {
      program: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', command],
    }
  }

  return {
    program: process.env.SHELL ?? '/bin/sh',
    args: ['-l', '-c', command],
  }
}

function lastOf(stream: Readable) {
  let kept = ''

  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    kept = `${kept}${chunk}`.slice(-OUTPUT_READ)
  })

  return () => kept
}

function tail(output: string) {
  const trimmed = output.trim()

  return trimmed.length > OUTPUT_KEPT
    ? `…${trimmed.slice(-OUTPUT_KEPT)}`
    : trimmed
}

/**
 * Stops what the command started too, which would otherwise keep writing in
 * the Working copy once the AI runs there. `execFile` never starts its own
 * process group, so the shell is spawned.
 */
function stopAll(platform: NodeJS.Platform, shell: ChildProcess) {
  const {pid} = shell

  if (pid === undefined) return

  if (platform === 'win32') {
    execFile(
      'taskkill',
      ['/pid', String(pid), '/T', '/F'],
      {windowsHide: true},
      () => undefined
    )

    return
  }

  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // The group already exited.
  }
}

/**
 * The Tree's Setup command is the user's own, so it runs outside the
 * Sandbox (ADR 0018). Resolves to why it failed, or null.
 */
export async function runSetup(
  platform: NodeJS.Platform,
  command: string,
  folder: string,
  timeoutMs = SETUP_TIMEOUT_MS
): Promise<string | null> {
  const {program, args} = shellFor(platform, command)

  const shell = spawn(program, args, {
    cwd: folder,
    detached: platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  const stdout = lastOf(shell.stdout)
  const stderr = lastOf(shell.stderr)
  let timedOut = false

  const timer = setTimeout(() => {
    timedOut = true
    stopAll(platform, shell)
  }, timeoutMs)

  return new Promise(resolve => {
    function failed(how: string) {
      clearTimeout(timer)

      const said = tail(`${stderr()}\n${stdout()}`)

      resolve(said === '' ? how : `${how}, ending “${said}”`)
    }

    shell.once('error', (error: NodeJS.ErrnoException) => {
      failed(`exit code ${error.code ?? 'unknown'}`)
    })

    shell.once('close', code => {
      if (timedOut) {
        failed(`stopped after ${String(timeoutMs / 60_000)} minutes`)
      } else if (code === 0) {
        clearTimeout(timer)
        resolve(null)
      } else {
        failed(`exit code ${String(code ?? 'unknown')}`)
      }
    })
  })
}
