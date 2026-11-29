import {execFile} from 'node:child_process'

const SETUP_TIMEOUT_MS = 10 * 60 * 1000

const OUTPUT_KEPT = 80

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

function tail(output: string) {
  const trimmed = output.trim()

  return trimmed.length > OUTPUT_KEPT
    ? `…${trimmed.slice(-OUTPUT_KEPT)}`
    : trimmed
}

/**
 * The Tree's Setup command is the user's own, so it runs outside the
 * Sandbox (ADR 0018). Resolves to why it failed, or null.
 */
export async function runSetup(
  platform: NodeJS.Platform,
  command: string,
  folder: string
): Promise<string | null> {
  const {program, args} = shellFor(platform, command)

  return new Promise(resolve => {
    execFile(
      program,
      args,
      {
        cwd: folder,
        timeout: SETUP_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(null)

          return
        }

        const how = error.killed
          ? `stopped after ${String(SETUP_TIMEOUT_MS / 60_000)} minutes`
          : `exit code ${String(error.code ?? 'unknown')}`

        const said = tail(`${stderr}\n${stdout}`)

        resolve(said === '' ? how : `${how}, ending “${said}”`)
      }
    )
  })
}
