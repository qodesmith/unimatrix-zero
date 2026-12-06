import type {AppServer} from './app-server'
import type {Method, Notification, ParamsOf, ResponseOf} from './wire'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {expect, it} from 'vitest'

import {signInToMcp} from './mcp-sign-in'

const THREAD = 'sign-in-thread'
const LOGIN = 'login-1'
const PAGE = 'http://127.0.0.1:4000/authorize?state=abc'

const mcp: McpServerConfig = {
  id: 'notes',
  transport: {type: 'http', url: 'https://notes.example.com/mcp', headers: {}},
}

const ANSWERS = new Map(
  Object.entries({
    'thread/start': {
      thread: {id: THREAD, path: null, forkedFromId: null},
      model: 'gpt-5',
    },
    'mcpServer/oauth/login': {authorizationUrl: PAGE, loginId: LOGIN},
    'thread/unsubscribe': {},
  } satisfies {[M in Method]?: ResponseOf<M>})
)

function fakeServer() {
  const listeners = new Set<(notification: Notification) => void>()
  const requests: {method: Method; params: unknown}[] = []

  const server: Pick<AppServer, 'request' | 'listen' | 'exited'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      requests.push({method, params})

      return ANSWERS.get(method) as ResponseOf<M>
    },
    listen(listener) {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
    exited: Promise.withResolvers<void>().promise,
  }

  function send(notification: Notification) {
    for (const listener of listeners) listener(notification)
  }

  function completed(success: boolean, loginId = LOGIN, threadId = THREAD) {
    send({
      method: 'mcpServer/oauthLogin/completed',
      params: {name: mcp.id, threadId, loginId, success},
    })
  }

  function started(status: string, threadId = THREAD) {
    send({
      method: 'mcpServer/startupStatus/updated',
      params: {
        threadId,
        name: mcp.id,
        status,
        error: null,
        failureReason: null,
      },
    })
  }

  return {server, requests, completed, started}
}

async function settled() {
  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })
}

function signIn(
  codex: ReturnType<typeof fakeServer>,
  {signal = new AbortController().signal, timeoutMs = 60_000} = {}
) {
  const pages: string[] = []

  const outcome = signInToMcp({
    server: codex.server,
    mcp,
    openPage: url => pages.push(url),
    signal,
    timeoutMs,
  })

  return {pages, outcome: outcome.then(() => 'signed in').catch(String)}
}

it('signs in on a thread kept out of the user’s history that holds the server alone, opens the page, and ends only once its own login completes and the thread connects again, then drops the thread', async () => {
  const codex = fakeServer()
  const {pages, outcome} = signIn(codex)
  await expect.poll(() => pages).toEqual([PAGE])

  codex.completed(false, 'another-login')
  codex.completed(false, LOGIN, 'another-thread')
  codex.completed(true)
  codex.started('starting')
  codex.started('ready', 'another-thread')
  const early = await Promise.race([outcome, settled().then(() => 'waiting')])
  codex.started('ready')

  expect(early).toBe('waiting')
  expect(await outcome).toBe('signed in')
  expect(codex.requests).toEqual([
    {
      method: 'thread/start',
      params: {
        ephemeral: true,
        config: {
          'mcp_servers.notes': {
            url: 'https://notes.example.com/mcp',
            http_headers: {},
            default_tools_approval_mode: 'writes',
          },
        },
      },
    },
    {
      method: 'mcpServer/oauth/login',
      params: {name: 'notes', threadId: THREAD},
    },
    {method: 'thread/unsubscribe', params: {threadId: THREAD}},
  ])
})

it('fails in plain words when the sign-in fails, and drops the thread', async () => {
  const codex = fakeServer()
  const {pages, outcome} = signIn(codex)
  await expect.poll(() => pages).toEqual([PAGE])
  codex.completed(false)

  expect(await outcome).toBe(
    'Error: Signing in to this server didn’t work. Try again.'
  )
  expect(codex.requests.at(-1)).toEqual({
    method: 'thread/unsubscribe',
    params: {threadId: THREAD},
  })
})

it('stops when the sign-in is canceled, and drops the thread', async () => {
  const codex = fakeServer()
  const cancel = new AbortController()
  const {pages, outcome} = signIn(codex, {signal: cancel.signal})
  await expect.poll(() => pages).toEqual([PAGE])
  cancel.abort()

  expect(await outcome).toBe('Error: Sign-in canceled.')
  expect(codex.requests.at(-1)?.method).toBe('thread/unsubscribe')
})

it('stops once the page doesn’t answer in time, and drops the thread', async () => {
  const codex = fakeServer()
  const {outcome} = signIn(codex, {timeoutMs: 0})

  expect(await outcome).toBe(
    'Error: The sign-in page didn’t answer in time. Try again.'
  )
  expect(codex.requests.at(-1)?.method).toBe('thread/unsubscribe')
})

it('starts no sign-in for a server Codex can’t take', async () => {
  const codex = fakeServer()

  const outcome = signInToMcp({
    server: codex.server,
    mcp: {
      id: 'streamed',
      transport: {type: 'sse', url: 'https://sse.example.com/sse', headers: {}},
    },
    openPage: () => undefined,
    signal: new AbortController().signal,
    timeoutMs: 60_000,
  })

  await expect(outcome).rejects.toThrow(
    'ChatGPT couldn’t start signing in to this server.'
  )
  expect(codex.requests).toEqual([])
})
