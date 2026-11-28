import type {AdminAsks} from '#modules/admin-asks/main'
import type {ProcessInfo} from './processes'

import fs from 'node:fs'
import path from 'node:path'

import {answerFile, askFile, askerOf, writeAskpass} from './askpass'
import {isSystemSudo} from './processes'

const ONLY_SUDO = 'Unimatrix Zero gives a password to sudo alone.'

const NO_REPLY =
  'Unimatrix Zero could not tell which conversation asked for admin rights. Run the command from the working folder.'

/** As long as any `sudo` remembers a password by default (Ubuntu's 15 minutes). */
const REMEMBERED_MS = 15 * 60 * 1000
const POLL_MS = 250
const HELPER_OPENS_MS = 50
const HELPER_OPENS_TRIES = 100

export interface AdminCommandsDeps {
  folder: string
  token: string
  platform: NodeJS.Platform
  ask: AdminAsks['ask']
  /** The Reply whose command runs in `folder`, when the app can tell. */
  replyAt: (folder: string) => {treeId: string; replyId: string} | null
  inspect: (pid: number) => Promise<ProcessInfo | null>
  commandLineOf: (pid: number) => Promise<string | null>
  isRunning: (pid: number) => boolean
  /** `sudo -K`. */
  forget: () => Promise<void>
  wait: (ms: number) => Promise<void>
}

// oxlint-disable-next-line no-bitwise -- open(2) flags are a bit field
const NO_WAIT = fs.constants.O_WRONLY | fs.constants.O_NONBLOCK

/**
 * Without a reader the open fails at once, so a helper that is gone hangs
 * nothing.
 */
function writeToPipe(file: string, line: string) {
  try {
    const pipe = fs.openSync(file, NO_WAIT)

    try {
      fs.writeSync(pipe, `${line}\n`)
    } finally {
      fs.closeSync(pipe)
    }

    return 'written'
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENXIO'
      ? 'no-reader'
      : 'gone'
  }
}

function readAsk(folder: string, pid: number) {
  const file = askFile(folder, pid)

  try {
    const [token = '', cwd = ''] = fs.readFileSync(file, 'utf8').split('\n')

    return {token, cwd}
  } catch {
    return null
  } finally {
    fs.rmSync(file, {force: true})
  }
}

export function createAdminCommands(deps: AdminCommandsDeps) {
  const {folder, isRunning, wait} = deps
  const handling = new Set<number>()
  const asked = new Set<number>()
  let watcher: fs.FSWatcher | null = null
  let stopped = false
  let allowed = 0

  /** The helper opens its pipe a moment after it asks. */
  async function deliver(pid: number, line: string) {
    const file = answerFile(folder, pid)

    for (let tries = 0; tries < HELPER_OPENS_TRIES; tries++) {
      if (writeToPipe(file, line) !== 'no-reader' || !isRunning(pid)) break

      await wait(HELPER_OPENS_MS)
    }

    fs.rmSync(file, {force: true})
  }

  function isWatched(pid: number, until: number) {
    return !stopped && isRunning(pid) && Date.now() < until
  }

  async function whenGone(pid: number, until = Date.now() + REMEMBERED_MS) {
    while (isWatched(pid, until)) {
      await wait(POLL_MS)
    }
  }

  async function abortWhenGone(pid: number, gone: AbortController) {
    await whenGone(pid, Infinity)
    gone.abort()
  }

  async function forgetAfter(pid: number) {
    await whenGone(pid)
    await deps.forget()
  }

  /**
   * `sudo` remembers the password for the shell that ran it, so it is cleared
   * when the `sudo` the card named ends and again when that shell does.
   */
  async function forgetAfterAllowed(sudoPid: number, shellPid: number) {
    allowed++

    try {
      await forgetAfter(sudoPid)
      await forgetAfter(shellPid)
    } finally {
      allowed--
    }
  }

  async function sudoBehind(pid: number) {
    const helper = await deps.inspect(pid)
    const sudo = helper && (await deps.inspect(helper.parentPid))

    return helper && sudo && isSystemSudo(sudo, deps.platform)
      ? {pid: helper.parentPid, shellPid: sudo.parentPid}
      : null
  }

  async function answerFor(pid: number) {
    const request = readAsk(folder, pid)

    // Silent, so a program without the token learns nothing.
    if (request?.token !== deps.token) return 'no:'

    const sudo = await sudoBehind(pid)

    if (!sudo) return `no:${ONLY_SUDO}`

    const reply = deps.replyAt(request.cwd)

    if (!reply) return `no:${NO_REPLY}`

    const again = asked.has(sudo.pid)

    if (!again) {
      asked.add(sudo.pid)
      void whenGone(sudo.pid).then(() => asked.delete(sudo.pid))
    }

    const gone = new AbortController()

    // The helper ends once answered, so this watches no longer than the card.
    void abortWhenGone(pid, gone)

    const result = await deps.ask({
      ...reply,
      command: (await deps.commandLineOf(sudo.pid)) ?? 'sudo',
      asksPassword: true,
      again,
      gone: gone.signal,
    })

    if (!result.allowed || result.password === null) return 'no:'

    void forgetAfterAllowed(sudo.pid, sudo.shellPid)

    return `ok:${result.password}`
  }

  async function handle(pid: number) {
    try {
      await deliver(pid, await answerFor(pid))
    } finally {
      handling.delete(pid)
    }
  }

  function scan() {
    if (stopped) return

    for (const name of fs.readdirSync(folder)) {
      const pid = askerOf(name)

      if (pid !== null && !handling.has(pid)) {
        handling.add(pid)
        void handle(pid)
      }
    }
  }

  return {
    /** Before any host starts, so the first command finds the helper. */
    start() {
      fs.rmSync(folder, {recursive: true, force: true})
      fs.mkdirSync(folder, {recursive: true, mode: 0o700})
      writeAskpass(folder)
      watcher = fs.watch(folder, scan)
    },

    async stop() {
      stopped = true
      watcher?.close()

      if (allowed > 0) await deps.forget()
    },
  }
}

function isInside(folder: string, inner: string) {
  const relative = path.relative(folder, inner)

  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * A command starts in its Tree's folder. One that moved elsewhere can still
 * be placed while a single Reply is streaming.
 */
export function replyRunningAt<T extends {treeId: string}>(
  streaming: T[],
  treeFolderFor: (treeId: string) => string,
  folder: string
) {
  const here = streaming.filter(({treeId}) =>
    isInside(treeFolderFor(treeId), folder)
  )

  const [only, ...others] = here.length > 0 ? here : streaming

  return only && others.length === 0 ? only : null
}
