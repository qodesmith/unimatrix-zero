import type {AppServer} from './app-server'
import type {Notification} from './wire'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {createInbox} from '#modules/inbox/main'

import {mcpConfigOf} from './mcp-servers'

export const MCP_SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000

const CANT_START = 'ChatGPT couldn’t start signing in to this server.'
const NOT_SIGNED_IN = 'Signing in to this server didn’t work. Try again.'
const NO_ANSWER = 'The sign-in page didn’t answer in time. Try again.'
const CANCELED = 'Sign-in canceled.'
const STOPPED = 'ChatGPT stopped before you signed in.'

interface McpSignInOptions {
  server: Pick<AppServer, 'request' | 'listen' | 'exited'>
  mcp: McpServerConfig
  openPage: (url: string) => void
  signal: AbortSignal
  timeoutMs: number
}

function cantStart(): never {
  throw new Error(CANT_START)
}

type Input =
  | {kind: 'completed'; success: boolean; loginId: string | null | undefined}
  | {kind: 'started'}
  | {kind: 'ended'; message: string}

function inputOf(
  notification: Notification,
  name: string,
  threadId: string | null
): Input | null {
  if (notification.method === 'mcpServer/oauthLogin/completed') {
    const {params} = notification

    if (params.name !== name || params.threadId !== threadId) return null

    return {kind: 'completed', success: params.success, loginId: params.loginId}
  }

  if (notification.method !== 'mcpServer/startupStatus/updated') return null

  const {params} = notification

  if (params.name !== name || params.threadId !== threadId) return null

  return params.status === 'ready' || params.status === 'failed'
    ? {kind: 'started'}
    : null
}

/**
 * Codex signs in to a server only for a thread that has it, so a thread kept
 * out of the user's history holds just this one. Once signed in, the thread
 * connects again, and its status reaches the app before the thread goes.
 */
export async function signInToMcp({
  server,
  mcp,
  openPage,
  signal,
  timeoutMs,
}: McpSignInOptions) {
  const config = mcpConfigOf([mcp])

  if (Object.keys(config).length === 0) throw new Error(CANT_START)

  const inbox = createInbox<Input>()
  let threadId: string | null = null

  const stop = server.listen(notification => {
    const input = inputOf(notification, mcp.id, threadId)

    if (input) inbox.push(input)
  })

  const timer = setTimeout(
    () => inbox.push({kind: 'ended', message: NO_ANSWER}),
    timeoutMs
  )

  function onAbort() {
    inbox.push({kind: 'ended', message: CANCELED})
  }

  signal.addEventListener('abort', onAbort, {once: true})

  if (signal.aborted) onAbort()

  void server.exited.then(() => inbox.push({kind: 'ended', message: STOPPED}))

  async function signedIn(loginId: string | undefined) {
    for (;;) {
      const input = await inbox.next()

      if (input.kind === 'ended') throw new Error(input.message)

      if (
        input.kind === 'completed' &&
        (!loginId || !input.loginId || input.loginId === loginId)
      ) {
        if (!input.success) throw new Error(NOT_SIGNED_IN)

        return
      }
    }
  }

  /** A cancel, a time-out or an exit now only cuts the wait short. */
  async function reconnected() {
    for (;;) {
      const input = await inbox.next()

      if (input.kind !== 'completed') return
    }
  }

  try {
    const opened = await server
      .request('thread/start', {ephemeral: true, config})
      .catch(cantStart)

    threadId = opened.thread.id

    const login = await server
      .request('mcpServer/oauth/login', {name: mcp.id, threadId})
      .catch(cantStart)

    if (!signal.aborted) openPage(login.authorizationUrl)

    await signedIn(login.loginId)
    await reconnected()
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    stop()

    if (threadId !== null) {
      await server
        .request('thread/unsubscribe', {threadId})
        .catch(() => undefined)
    }
  }
}
