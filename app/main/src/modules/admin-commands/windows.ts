import type {AdminAsks} from '#modules/admin-asks/main'

import {writeScript} from '#modules/git-wrapper/main'
import {execFile} from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import {z} from 'zod'

export const WINDOWS_ADMIN_PROGRAM = 'uz-admin.exe'

const NO_REPLY =
  'uz-admin: Unimatrix Zero could not tell which conversation asked for admin rights. Run the command from the working folder.'

const DENIED = 'uz-admin: the user said no on the card.'

const NOT_ELEVATED =
  'uz-admin: Windows did not give admin rights. The user said no, or no administrator allowed it.'

const NEVER_STARTED =
  'uz-admin: Windows allowed the command, but it never started.'

const STARTS_WITHIN_MS = 30_000

const FirstLineSchema = z.discriminatedUnion('role', [
  z.object({
    role: z.literal('ask'),
    cwd: z.string(),
    args: z.array(z.string()).min(1),
  }),
  z.object({role: z.literal('run'), nonce: z.string()}),
])

type Ask = Extract<z.infer<typeof FirstLineSchema>, {role: 'ask'}>

export interface WindowsAdminDeps {
  /** Its random name is the secret: only a command the AI runs is told it. */
  pipe: string
  ask: AdminAsks['ask']
  replyAt: (folder: string) => {treeId: string; replyId: string} | null
  /** Brings up UAC for the helper. False when Windows gave no admin rights. */
  elevate: (nonce: string) => Promise<boolean>
  newNonce: () => string
  startsWithinMs?: number
}

interface Waiting {
  ask: Ask
  asker: net.Socket
  started: (runner: boolean) => void
}

/** The command as the card names it. */
export function shownCommand(args: string[]) {
  return args
    .map(arg => (/[\s"]/.test(arg) ? JSON.stringify(arg) : arg))
    .join(' ')
}

function parseFirstLine(line: string) {
  try {
    return FirstLineSchema.safeParse(JSON.parse(line)).data ?? null
  } catch {
    return null
  }
}

function fail(asker: net.Socket, message: string) {
  asker.end(`${JSON.stringify({exit: 1, message})}\n`)
}

export function createWindowsAdmin(deps: WindowsAdminDeps) {
  const waiting = new Map<string, Waiting>()
  let queue = Promise.resolve()

  const server = net.createServer(socket => {
    let buffered = ''

    function onData(chunk: Buffer) {
      buffered += chunk.toString('utf8')

      const end = buffered.indexOf('\n')

      if (end === -1) return

      socket.off('data', onData)
      socket.pause()
      accept(socket, parseFirstLine(buffered.slice(0, end)))
    }

    socket.on('data', onData)
    socket.on('error', () => {
      socket.destroy()
    })
  })

  function accept(
    socket: net.Socket,
    first: z.infer<typeof FirstLineSchema> | null
  ) {
    if (first?.role === 'ask') {
      // Two UAC prompts look the same, so one card and its prompt at a time.
      queue = queue
        .then(async () => serve(socket, first))
        .catch(() => {
          socket.destroy()
        })
      socket.resume()

      return
    }

    const run = first && waiting.get(first.nonce)

    if (!first || !run) {
      socket.destroy()

      return
    }

    waiting.delete(first.nonce)
    run.started(true)
    socket.write(`${JSON.stringify({args: run.ask.args, cwd: run.ask.cwd})}\n`)
    socket.pipe(run.asker)
    socket.resume()
    run.asker.on('close', () => {
      socket.destroy()
    })
  }

  async function serve(asker: net.Socket, ask: Ask) {
    if (asker.destroyed) return

    const reply = deps.replyAt(ask.cwd)

    if (!reply) {
      fail(asker, NO_REPLY)

      return
    }

    const gone = new AbortController()

    asker.on('close', () => {
      gone.abort()
    })

    const result = await deps.ask({
      ...reply,
      command: shownCommand(ask.args),
      asksPassword: false,
      gone: gone.signal,
    })

    if (gone.signal.aborted) return

    if (!result.allowed) {
      fail(asker, DENIED)

      return
    }

    const nonce = deps.newNonce()

    const started = new Promise<boolean>(resolve => {
      waiting.set(nonce, {ask, asker, started: resolve})
    })

    if (!(await deps.elevate(nonce))) {
      waiting.delete(nonce)
      fail(asker, NOT_ELEVATED)

      return
    }

    const timer = setTimeout(() => {
      waiting.get(nonce)?.started(false)
    }, deps.startsWithinMs ?? STARTS_WITHIN_MS)

    if (!(await started)) {
      waiting.delete(nonce)
      fail(asker, NEVER_STARTED)
    }

    clearTimeout(timer)
  }

  return {
    async start() {
      return new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(deps.pipe, resolve)
      })
    },

    stop() {
      server.close()
    },
  }
}

/** Doubled, as PowerShell reads a quote inside single quotes. */
function quoted(text: string) {
  return `'${text.replaceAll("'", "''")}'`
}

/**
 * `-Verb RunAs` is what brings up UAC, which names the helper and shows an
 * unknown publisher: the helper is unsigned (ADR 0029).
 */
export async function elevateHelper(
  program: string,
  pipe: string,
  nonce: string
) {
  const start = `Start-Process -FilePath ${quoted(program)} -ArgumentList ${['--elevated', pipe, nonce].map(quoted).join(',')} -Verb RunAs -WindowStyle Hidden`

  return new Promise<boolean>(resolve => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', start],
      {windowsHide: true},
      error => {
        resolve(!error)
      }
    )
  })
}

/** Beside the program, which reads the pipe's name from it. */
export function writeWindowsAdmin(
  folder: string,
  shipped: string,
  pipe: string
) {
  writeScript(
    path.join(folder, 'uz-admin.json'),
    `${JSON.stringify({pipe}, null, 2)}\n`
  )

  if (!fs.existsSync(shipped)) return

  try {
    fs.copyFileSync(shipped, path.join(folder, WINDOWS_ADMIN_PROGRAM))
  } catch (error) {
    // One left running from the last launch holds the old file.
    process.stderr.write(`uz-admin.exe wasn't replaced: ${String(error)}\n`)
  }
}

/** Folder names match what `scripts/build-admin-exe.ts` writes. */
export function shippedAdminExe(builds: string, arch: string) {
  return path.join(builds, `win32-${arch}`, WINDOWS_ADMIN_PROGRAM)
}
