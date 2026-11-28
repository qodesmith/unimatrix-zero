import {execFile} from 'node:child_process'
import path from 'node:path'

export interface ProcessInfo {
  parentPid: number
  /** The effective user: 0 for a program running as root. */
  userId: number
  /** The program's file on macOS; on Linux only its name. */
  program: string
}

const PS = '/bin/ps'
const ROW = /^\s*(?<parent>\d+)\s+(?<user>\d+)\s+(?<program>.+?)\s*$/

async function ps(columns: string, pid: number) {
  return new Promise<string | null>(resolve => {
    execFile(
      PS,
      ['-o', columns, '-p', String(pid)],
      {timeout: 5000},
      (error, stdout) => {
        resolve(error ? null : stdout)
      }
    )
  })
}

export function parseProcess(row: string): ProcessInfo | null {
  const found = ROW.exec(row.split('\n')[0] ?? '')?.groups

  if (!found?.parent || !found.user || !found.program) return null

  return {
    parentPid: Number(found.parent),
    userId: Number(found.user),
    program: found.program,
  }
}

export async function inspectProcess(pid: number) {
  const row = await ps('ppid=,uid=,comm=', pid)

  return row === null ? null : parseProcess(row)
}

export async function commandLineOf(pid: number) {
  const line = (await ps('args=', pid))?.trim()

  return line === undefined || line === '' ? null : line
}

/**
 * A program the AI puts first on `PATH` runs as the user. Only the system's
 * own `sudo` runs as root before any password is given.
 */
export function isSystemSudo(
  {userId, program}: ProcessInfo,
  platform: NodeJS.Platform
) {
  if (userId !== 0) return false

  return platform === 'darwin'
    ? program === '/usr/bin/sudo'
    : path.basename(program) === 'sudo'
}

/** A root program answers `EPERM`, which still means it runs. */
export function isRunning(pid: number) {
  try {
    process.kill(pid, 0)

    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/** `sudo -K` needs no password, and clears every one `sudo` remembers. */
export async function forgetSudoPassword() {
  return new Promise<void>(resolve => {
    execFile('/usr/bin/sudo', ['-K'], {timeout: 5000}, () => {
      resolve()
    })
  })
}
