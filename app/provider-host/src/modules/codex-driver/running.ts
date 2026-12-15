import type {WhenIdle} from '#modules/idle/main'
import type {AppServer, OpenAppServer} from './app-server'
import type {LoadedThread} from './threads'
import type {Notification} from './wire'
import type {SignInRequest} from '@uz/contract/host'

export interface Running {
  server: AppServer
  threads: Map<string, LoadedThread>
  writing: number
  wake: (() => void) | undefined
  /** Closes once nothing writes, rather than when idle. */
  closeSoon: boolean
}

interface AppServersOptions {
  open: OpenAppServer
  whenIdle: WhenIdle
  listen: (notification: Notification) => void
}

/** One app-server at a time takes new work, and each closes once idle. */
export function createAppServers({open, whenIdle, listen}: AppServersOptions) {
  let current: Running | null = null
  let starting: Promise<Running> | null = null
  // Codex refuses a resume elsewhere while a closing app-server still holds the thread.
  const closing = new Set<Promise<void>>()

  function forget(running: Running) {
    if (current === running) current = null
  }

  async function forgetOnExit(running: Running) {
    await running.server.exited
    running.wake?.()
    forget(running)
  }

  async function start(vendorProgram: SignInRequest) {
    await Promise.all(closing)

    const server = await open(vendorProgram)
    server.listen(listen)

    const running: Running = {
      server,
      threads: new Map(),
      writing: 0,
      wake: undefined,
      closeSoon: false,
    }

    void forgetOnExit(running)

    current = running

    return running
  }

  function close(running: Running) {
    running.wake?.()
    forget(running)

    const {exited} = running.server
    closing.add(exited)
    void exited.then(() => closing.delete(exited))
    void running.server.close()
  }

  async function claim(vendorProgram: SignInRequest) {
    const running =
      current ??
      (await (starting ??= start(vendorProgram).finally(() => {
        starting = null
      })))

    running.wake?.()
    running.writing += 1

    return running
  }

  function release(running: Running) {
    running.writing -= 1

    if (running.writing > 0) return

    if (running.closeSoon) {
      close(running)

      return
    }

    running.wake?.()
    running.wake = whenIdle(() => {
      close(running)
    })
  }

  // Codex reconnects a server after a sign-in only on the app-server that signed in, and a
  // resume of a thread a client subscribes to returns it unchanged: resume on a new app-server.
  function mcpSignedIn(serverId: string) {
    const running = current

    if (!running) return

    const holding = [...running.threads.values()].some(
      thread =>
        thread.config !== null && `mcp_servers.${serverId}` in thread.config
    )

    if (!holding) return

    running.closeSoon = true

    if (running.writing === 0) close(running)
  }

  /**
   * An app-server keeps its sign-in in memory. Resolves once the idle one has
   * exited; one still writing closes once nothing writes there.
   */
  async function closeAll() {
    const running = current

    if (running) {
      running.closeSoon = true

      if (running.writing === 0) close(running)
    }

    await Promise.all(closing)
  }

  // A resume on another app-server would find the thread's writer still here.
  async function unload(threadIds: string[]) {
    const running = current

    if (!running) return

    const held = threadIds.filter(id => running.threads.delete(id))

    if (held.length === 0) return

    running.wake?.()
    running.writing += 1

    try {
      for (const threadId of held) {
        await running.server.request('thread/unsubscribe', {threadId})
      }
    } finally {
      release(running)
    }
  }

  return {claim, release, forget, mcpSignedIn, unload, closeAll}
}
