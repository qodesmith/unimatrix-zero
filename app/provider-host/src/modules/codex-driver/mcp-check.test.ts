import type {AppServer} from './app-server'
import type {Method, Notification, ParamsOf, ResponseOf} from './wire'
import type {HostMcpServerStatus} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {expect, it} from 'vitest'

import {checkMcpOn} from './mcp-check'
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

function setUp() {
  const listeners = new Set<(notification: Notification) => void>()
  const requests: {method: Method; params: unknown}[] = []
  const threadStarted = Promise.withResolvers<void>()
  const statuses: HostMcpServerStatus[] = []

  const server: Pick<AppServer, 'request' | 'listen'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      requests.push({method, params})

      if (method === 'thread/start') threadStarted.resolve()

      return ANSWERS.get(method) as ResponseOf<M>
    },
    listen(listener) {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
  }

  const mcpStatuses = createMcpStatuses()
  mcpStatuses.listen(status => statuses.push(status))
  mcpStatuses.watch(server)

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

  return {server, mcpStatuses, requests, threadStarted, statuses, started}
}

it('starts a thread kept out of the history with the servers Codex takes, reports each one’s status, and drops the thread once none is pending', async () => {
  const codex = setUp()

  const checked = checkMcpOn({
    server: codex.server,
    statuses: codex.mcpStatuses,
    servers: [notes, files, events],
    timeoutMs: 60_000,
  })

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
  expect(codex.statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'pending'},
    {type: 'MCP_SERVER_STATUS', serverId: 'files', status: 'pending'},
    {type: 'MCP_SERVER_STATUS', serverId: 'files', status: 'connected'},
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'needs-sign-in'},
  ])
})

it('drops the thread once the time is up, with a server still pending', async () => {
  const codex = setUp()

  await checkMcpOn({
    server: codex.server,
    statuses: codex.mcpStatuses,
    servers: [notes],
    timeoutMs: 0,
  })

  expect(codex.requests.map(({method}) => method)).toEqual([
    'thread/start',
    'thread/unsubscribe',
  ])
})

it('starts no thread for servers Codex can’t take', async () => {
  const codex = setUp()

  await checkMcpOn({
    server: codex.server,
    statuses: codex.mcpStatuses,
    servers: [events],
    timeoutMs: 60_000,
  })

  expect(codex.requests).toEqual([])
})
