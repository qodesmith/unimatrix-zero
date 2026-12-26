import type {AdminAsks} from '#modules/admin-asks/main'
import type {AdminRun, AdminRunResult} from './as-admin'
import type {AsksFolderDeps} from './asks-folder'

import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import {SUDO} from './as-admin'
import {createAsksFolder} from './asks-folder'
import {ASK_FILES} from './client'
import {CLOSED, DENIED, NO_REPLY, shownCommand} from './shared'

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
 * `sudo`'s and `sudo-rs`'s refusals. Not anchored to a line's start: one can
 * follow the password prompt.
 */
const REFUSED = /sudoers|Sorry, user |I'm afraid I can't do that/u

const PASSWORD_TRIES = 3

// oxlint-disable-next-line no-bitwise -- open(2) flags are a bit field
const WRITE_NO_WAIT = fs.constants.O_WRONLY | fs.constants.O_NONBLOCK
const STILL_THERE_MS = 1000

export interface UnixAdminDeps extends AsksFolderDeps {
  ask: AdminAsks['ask']
  replyAt: (folder: string) => {treeId: string; replyId: string} | null
  run: (run: AdminRun) => Promise<AdminRunResult>
  newMark: () => string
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

/** The client opens its own ends first, so a pipe with no reader has no client. */
function takeAsk(folder: string): Pipes | null {
  const opened: net.Socket[] = []

  function open(name: string) {
    const pipe = openPipe(path.join(folder, name))
    opened.push(pipe)

    return pipe
  }

  try {
    const pipes = {
      out: open(ASK_FILES.out),
      err: open(ASK_FILES.err),
      exit: open(ASK_FILES.exit),
    }

    fs.writeFileSync(path.join(folder, ASK_FILES.taken), '', {flag: 'wx'})

    return pipes
  } catch {
    for (const pipe of opened) pipe.destroy()

    return null
  }
}

export function createUnixAdmin(deps: UnixAdminDeps) {
  const serving = new Map<string, (message: string) => void>()

  const asks = createAsksFolder(deps, name => {
    void serve(name)
  })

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
    const pipes = command && takeAsk(folder)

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

  return {
    start() {
      asks.start()
    },

    stop() {
      asks.stop()

      for (const [name, fail] of serving) {
        serving.delete(name)
        fail(CLOSED)
      }
    },
  }
}
