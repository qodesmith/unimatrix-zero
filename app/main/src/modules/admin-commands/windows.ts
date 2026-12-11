import type {AdminAsks} from '#modules/admin-asks/main'

import {writeScript} from '#modules/git-wrapper/main'
import {execFile} from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import {z} from 'zod'

import {DENIED, NO_REPLY, shownCommand} from './shared'

const WINDOWS_ADMIN_PROGRAM = 'uz-admin.exe'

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

interface PlacedReply {
  treeId: string
  replyId: string
}

export interface WindowsAdminDeps {
  /** Its random name is the secret: only a command the AI runs is told it. */
  pipe: string
  ask: AdminAsks['ask']
  replyAt: (folder: string) => PlacedReply | null
  elevate: (nonce: string) => Promise<boolean>
  /** Lets a command inside MXC open the pipe, which Node makes with no way to. */
  secure: (pipe: string) => Promise<void>
  newNonce: () => string
  wait: (ms: number) => Promise<void>
}

interface Waiting {
  ask: Ask
  asker: net.Socket
  started: (runner: boolean) => void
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
      const reply = deps.replyAt(first.cwd)

      if (!reply) {
        fail(socket, NO_REPLY)

        return
      }

      // Two UAC prompts look the same, so one card and its prompt at a time.
      queue = queue
        .then(async () => serve(socket, first, reply))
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

  async function giveUpOn(nonce: string) {
    await deps.wait(STARTS_WITHIN_MS)
    waiting.get(nonce)?.started(false)
  }

  async function serve(asker: net.Socket, ask: Ask, reply: PlacedReply) {
    if (asker.destroyed) return

    const gone = new AbortController()

    asker.on('close', () => {
      gone.abort()
    })

    const result = await deps.ask({
      ...reply,
      command: shownCommand(ask.args),
      args: ask.args,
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

    void giveUpOn(nonce)

    if (!(await started)) {
      waiting.delete(nonce)
      fail(asker, NEVER_STARTED)
    }
  }

  return {
    async start() {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(deps.pipe, resolve)
      })
      await deps.secure(deps.pipe)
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

/**
 * The shipped copy, as for UAC: the one beside the AI's commands is theirs to
 * replace.
 */
export async function securePipe(program: string, pipe: string) {
  return new Promise<void>((resolve, reject) => {
    execFile(
      program,
      ['--secure', pipe],
      {windowsHide: true},
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message))

          return
        }

        resolve()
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

/** Folder names match what `bun run build:admin-exe` writes. */
export function shippedAdminExe(builds: string, arch: string) {
  return path.join(builds, `win32-${arch}`, WINDOWS_ADMIN_PROGRAM)
}
