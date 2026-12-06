import type {AppServer} from './app-server'
import type {McpStatuses} from './mcp-servers'
import type {Method, Notification, ParamsOf, ResponseOf} from './wire'
import type {HostMcpServerStatus} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {expect, it} from 'vitest'

import {checkMcpServers} from './mcp-check'
import {createMcpStatuses} from './mcp-servers'

const THREAD = 'check-thread'

const notes: McpServerConfig = {
  id: 'notes',
  transport: {type: 'http', url: 'https://notes.example.com/mcp', headers: {}},
}

const files: McpServerConfig = {
  id: 'files',
  transport: {type: 'stdio', command: 'files-mcp', args: [], env: {}},
}

const events: McpServerConfig = {
  id: 'events',
  transport: {type: 'sse', url: 'https://events.example.com/sse', headers: {}},
}

const ANSWERS = new Map(
  Object.entries({
    'thread/start': {
      thread: {id: THREAD, path: null, forkedFromId: null},
      model: 'gpt-5',
    },
    'thread/unsubscribe': {},
    'mcpServerStatus/list': {
      data: [{name: 'notes', runtimeStatus: 'authenticationRequired'}],
    },
  } satisfies {[M in Method]?: ResponseOf<M>})
)

function fakeAppServer() {
  const listeners = new Set<(notification: Notification) => void>()
  const requests: {method: Method; params: unknown}[] = []
  const threadStarted = Promise.withResolvers<void>()
  const exited = Promise.withResolvers<void>()
  const seen = {closed: false}

  const server: Pick<AppServer, 'request' | 'listen' | 'close' | 'exited'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      requests.push({method, params})

      if (method === 'thread/start') threadStarted.resolve()

      return ANSWERS.get(method) as ResponseOf<M>
    },
    listen(listener) {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
    async close() {
      seen.closed = true
      exited.resolve()
    },
    exited: exited.promise,
  }

  function started(name: string, status: string) {
    for (const listener of listeners) {
      listener({
        method: 'mcpServer/startupStatus/updated',
        params: {
          threadId: THREAD,
          name,
          status,
          error: status === 'failed' ? 'It stopped.' : null,
          failureReason: null,
        },
      })
    }
  }

  return {server, requests, threadStarted, seen, started, exit: exited.resolve}
}

/** The driver's feed, and a check whose app-server reports to its own. */
function setUp() {
  const codex = fakeAppServer()
  const feed = createMcpStatuses()
  const statuses: HostMcpServerStatus[] = []
  let opened = 0

  feed.listen(status => statuses.push(status))

  async function check(servers: McpServerConfig[], timeoutMs = 60_000) {
    return checkMcpServers(
      {
        open: async (own: McpStatuses) => {
          opened++
          own.watch(codex.server)

          return codex.server
        },
        statuses: feed,
        timeoutMs,
      },
      servers
    )
  }

  return {codex, feed, statuses, check, opened: () => opened}
}

it('starts a thread kept out of the history with the servers Codex takes, reports each one’s status but never pending, then drops the thread and stops Codex once none is pending', async () => {
  const {codex, statuses, check} = setUp()

  const checked = check([notes, files, events])

  await codex.threadStarted.promise
  codex.started('notes', 'starting')
  codex.started('files', 'starting')
  codex.started('files', 'ready')
  codex.started('notes', 'failed')
  await checked

  expect(codex.requests.map(({method}) => method)).toEqual([
    'thread/start',
    'mcpServerStatus/list',
    'thread/unsubscribe',
  ])
  expect(codex.requests[0]?.params).toMatchObject({
    ephemeral: true,
    config: {
      'mcp_servers.notes': {url: 'https://notes.example.com/mcp'},
      'mcp_servers.files': {command: 'files-mcp'},
    },
  })
  expect(codex.requests[2]?.params).toEqual({threadId: THREAD})
  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'files', status: 'connected'},
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'needs-sign-in'},
  ])
  expect(codex.seen.closed).toBe(true)
})

it('drops the thread and stops Codex once the time is up, with a server still pending', async () => {
  const {codex, statuses, check} = setUp()

  await check([notes], 0)

  expect(codex.requests.map(({method}) => method)).toEqual([
    'thread/start',
    'thread/unsubscribe',
  ])
  expect(statuses).toEqual([])
  expect(codex.seen.closed).toBe(true)
})

it('starts no Codex for servers it can’t take', async () => {
  const {check, opened} = setUp()

  await check([events])

  expect(opened()).toBe(0)
})

it('drops a check’s status for a server something newer reported, as a sign-in’s reconnect', async () => {
  const {codex, feed, statuses, check} = setUp()
  const signIn = fakeAppServer()
  feed.expect([notes])
  feed.watch(signIn.server)

  const checked = check([notes, files])

  await codex.threadStarted.promise
  signIn.started('notes', 'ready')
  codex.started('notes', 'failed')
  codex.started('files', 'ready')
  await checked

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'connected'},
    {type: 'MCP_SERVER_STATUS', serverId: 'files', status: 'connected'},
  ])
})

it('reports each server not yet settled as failed when Codex stops during the check', async () => {
  const {codex, statuses, check} = setUp()

  const checked = check([notes, files])

  await codex.threadStarted.promise
  codex.started('files', 'ready')
  codex.exit()
  await checked

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'files', status: 'connected'},
    {
      type: 'MCP_SERVER_STATUS',
      serverId: 'notes',
      status: 'failed',
      message: 'ChatGPT stopped before it could check this server.',
    },
  ])
})
