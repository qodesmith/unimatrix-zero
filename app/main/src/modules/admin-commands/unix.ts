import type {AdminAsks} from '#modules/admin-asks/main'
import type {AdminRun, AdminRunResult} from './as-admin'

import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import {SUDO} from './as-admin'
import {ASK_FILES, isAsk} from './client'
import {CLOSED, DENIED, NO_REPLY, shownCommand} from './shared'

/** `sudo`'s and `sudo-rs`'s password prompts, which say nothing of why. */
const PROMPT = /\[sudo[^\]]*\][^:]*:\s*/gu

function wrongPassword(said: string) {
  return `uz-admin: sudo didn’t take the password, so the command didn’t run. It said: ${said.replaceAll(PROMPT, '').trim()} Tell the user in plain words.`
}

const NOT_AN_ADMIN =
  'uz-admin: this user account can’t use sudo, so admin commands can’t run on this computer. Tell the user in plain words.'

const NO_SUDO = `uz-admin: this computer has no sudo at ${SUDO}, so admin commands can’t run here. Tell the user in plain words.`

function cantStart(reason: string) {
  return `uz-admin: the app couldn’t start the command in its folder (${reason}), so it didn’t run. Tell the user in plain words.`
}

/**
 * How `sudo` and Ubuntu's `sudo-rs` refuse an account that may not use them.
 * Not anchored to a line's start: it can follow the password prompt.
 */
const REFUSED = /sudoers|Sorry, user |I'm afraid I can't do that/u

/** As many as `sudo` itself gives. */
const PASSWORD_TRIES = 3
const CLIENT_OPENS_MS = 50
const CLIENT_OPENS_TRIES = 100

// oxlint-disable-next-line no-bitwise -- open(2) flags are a bit field
const WRITE_NO_WAIT = fs.constants.O_WRONLY | fs.constants.O_NONBLOCK
const STILL_THERE_MS = 1000

export interface UnixAdminDeps {
  /** Where the client leaves its asks: a temp folder, writable in a Sandbox. */
  asks: string
  ask: AdminAsks['ask']
  /** The Reply whose command runs in `folder`, when the app can tell. */
  replyAt: (folder: string) => {treeId: string; replyId: string} | null
  run: (run: AdminRun) => Promise<AdminRunResult>
  newMark: () => string
  wait: (ms: number) => Promise<void>
}

interface Pipes {
  out: net.Socket
  err: net.Socket
  exit: net.Socket
}

function readCommand(folder: string) {
  try {
    const [cwd, ...args] = fs
      .readFileSync(path.join(folder, ASK_FILES.command), 'utf8')
      .split('\0')
      .slice(0, -1)

    return cwd !== undefined && args.length > 0 ? {cwd, args} : null
  } catch {
    return null
  }
}

function openPipe(file: string) {
  const fd = fs.openSync(file, WRITE_NO_WAIT)
  const pipe = new net.Socket({fd, readable: false, writable: true})

  pipe.on('error', () => {
    pipe.destroy()
  })

  return pipe
}

export function createUnixAdmin(deps: UnixAdminDeps) {
  const serving = new Map<string, (message: string) => void>()
  /** An answered ask's folder stays until its client removes it. */
  const seen = new Set<string>()
  let watcher: fs.FSWatcher | null = null
  let stopped = false

  /** The client opens each pipe a moment after it asks. */
  async function openForWrite(file: string) {
    for (let tries = 0; tries < CLIENT_OPENS_TRIES; tries++) {
      try {
        return openPipe(file)
      } catch (error) {
        const noReader =
          error instanceof Error && 'code' in error && error.code === 'ENXIO'

        if (!noReader) return null
      }

      await deps.wait(CLIENT_OPENS_MS)
    }

    return null
  }

  async function openPipes(folder: string): Promise<Pipes | null> {
    const [out, err, exit] = await Promise.all(
      [ASK_FILES.out, ASK_FILES.err, ASK_FILES.exit].map(async name =>
        openForWrite(path.join(folder, name))
      )
    )

    if (out && err && exit) return {out, err, exit}

    for (const pipe of [out, err, exit]) pipe?.destroy()

    return null
  }

  /**
   * The client skips an empty line. One that can't be written means the
   * command that asked is gone.
   */
  async function watch(exit: net.Socket, gone: AbortController) {
    exit.on('close', () => {
      gone.abort()
    })

    while (!exit.writableEnded && !exit.destroyed) {
      exit.write('\n')
      await deps.wait(STILL_THERE_MS)
    }
  }

  async function answerFor(
    {cwd, args}: {cwd: string; args: string[]},
    {out, err}: Pipes,
    gone: AbortSignal
  ): Promise<{code: number; message?: string} | null> {
    const reply = deps.replyAt(cwd)

    if (!reply) return {code: 1, message: NO_REPLY}

    let said = ''

    for (let tries = 0; tries < PASSWORD_TRIES; tries++) {
      const result = await deps.ask({
        ...reply,
        command: shownCommand(args),
        args,
        asksPassword: true,
        ...(tries > 0 && {again: true}),
        gone,
      })

      if (gone.aborted) return null

      if (!result.allowed || result.password === null) {
        return {code: 1, message: DENIED}
      }

      const ran = await deps.run({
        args,
        cwd,
        password: result.password,
        mark: deps.newMark(),
        stdout: out,
        stderr: err,
      })

      if (ran.started) return {code: ran.exit}

      if ('missing' in ran) return {code: 1, message: NO_SUDO}

      if ('failed' in ran) return {code: 1, message: cantStart(ran.failed)}

      if (REFUSED.test(ran.said)) return {code: 1, message: NOT_AN_ADMIN}

      ;({said} = ran)
    }

    return {code: 1, message: wrongPassword(said)}
  }

  async function serve(name: string) {
    const folder = path.join(deps.asks, name)
    const command = readCommand(folder)
    const pipes = command && (await openPipes(folder))

    if (!pipes) {
      fs.rmSync(folder, {recursive: true, force: true})

      return
    }

    const gone = new AbortController()

    function finish(code: number, message?: string) {
      if (message !== undefined) pipes?.err.write(`${message}\n`)

      pipes?.exit.end(`${code}\n`)
      pipes?.out.end()
      pipes?.err.end()
    }

    void watch(pipes.exit, gone)
    serving.set(name, message => {
      finish(1, message)
    })

    const answer = await answerFor(command, pipes, gone.signal)

    if (!serving.delete(name)) return

    if (answer) {
      finish(answer.code, answer.message)

      return
    }

    for (const pipe of [pipes.out, pipes.err, pipes.exit]) pipe.destroy()

    fs.rmSync(folder, {recursive: true, force: true})
  }

  function scan() {
    if (stopped) return

    for (const name of fs.readdirSync(deps.asks)) {
      if (isAsk(name) && !seen.has(name)) {
        seen.add(name)
        void serve(name)
      }
    }
  }

  return {
    start() {
      fs.rmSync(deps.asks, {recursive: true, force: true})
      fs.mkdirSync(deps.asks, {mode: 0o700})
      watcher = fs.watch(deps.asks, scan)
    },

    stop() {
      stopped = true
      watcher?.close()

      for (const [name, fail] of serving) {
        serving.delete(name)
        fail(CLOSED)
      }
    },
  }
}
