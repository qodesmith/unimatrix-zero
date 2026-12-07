import type {AppServer} from './app-server'
import type {Method, Notification, ParamsOf, ResponseOf} from './wire'
import type {HostMcpServerStatus} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {expect, it} from 'vitest'
import {z} from 'zod'

import {createMcpStatuses} from './mcp-servers'

const THREAD = 'thread-1'

const ListedSchema = z.looseObject({serverName: z.string()})

function stdio(id: string): McpServerConfig {
  return {id, transport: {type: 'stdio', command: 'npx', args: [], env: {}}}
}

function setUp(runtimeStatus: (name: string) => string) {
  const listeners = new Set<(notification: Notification) => void>()
  const listed: unknown[] = []
  const answering = new Map<string, () => void>()
  const statuses: HostMcpServerStatus[] = []

  const server: Pick<AppServer, 'request' | 'listen'> = {
    async request<M extends Method>(method: M, params: ParamsOf<M>) {
      listed.push({method, params})

      const {serverName: name} = ListedSchema.parse(params)

      const held = Promise.withResolvers<void>()
      answering.set(name, held.resolve)
      await held.promise

      return {
        data: [{name, runtimeStatus: runtimeStatus(name)}],
      } as ResponseOf<M>
    },
    listen(listener) {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
  }

  const mcp = createMcpStatuses()
  mcp.listen(status => statuses.push(status))
  mcp.watch(server)

  function started(name: string, status: string, error: string | null = null) {
    for (const listener of listeners) {
      listener({
        method: 'mcpServer/startupStatus/updated',
        params: {threadId: THREAD, name, status, error, failureReason: null},
      })
    }
  }

  async function answer(name: string) {
    await expect.poll(() => answering.has(name)).toBe(true)
    answering.get(name)?.()
    answering.delete(name)
  }

  return {mcp, statuses, listed, started, answer}
}

it('reports a Tree’s servers starting and connected, and a failed one as needing a sign-in when Codex says so for that server on that thread, or failed in Codex’s words without the command it tells the user to run; never Codex’s own servers', async () => {
  const codex = setUp(name =>
    name === 'notes' ? 'authenticationRequired' : 'failed'
  )

  codex.mcp.expect([stdio('notes'), stdio('files')])

  codex.started('codex_apps', 'starting')
  codex.started('notes', 'starting')
  codex.started('files', 'ready')
  codex.started(
    'notes',
    'failed',
    'The notes MCP server is not logged in. Run `codex mcp login notes`.'
  )
  await codex.answer('notes')
  codex.started(
    'files',
    'failed',
    'MCP client for `files` failed to start: program not found. Run `codex mcp list` to check it.'
  )
  await codex.answer('files')

  await expect
    .poll(() => codex.statuses)
    .toEqual([
      {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'pending'},
      {type: 'MCP_SERVER_STATUS', serverId: 'files', status: 'connected'},
      {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'needs-sign-in'},
      {
        type: 'MCP_SERVER_STATUS',
        serverId: 'files',
        status: 'failed',
        message: 'MCP client for `files` failed to start: program not found.',
      },
    ])
  expect(codex.listed).toEqual(
    ['notes', 'files'].map(serverName => ({
      method: 'mcpServerStatus/list',
      params: {threadId: THREAD, serverName, detail: 'toolsAndAuthOnly'},
    }))
  )
})

it('says each part of Codex’s reason for a failure once, where Codex repeats it', async () => {
  const codex = setUp(() => 'failed')
  codex.mcp.expect([stdio('broken')])

  codex.started(
    'broken',
    'failed',
    'MCP client for `broken` failed to start: MCP startup failed: handshaking with MCP server failed: connection closed: initialize response: connection closed: initialize response'
  )
  await codex.answer('broken')

  await expect
    .poll(() => codex.statuses)
    .toEqual([
      {
        type: 'MCP_SERVER_STATUS',
        serverId: 'broken',
        status: 'failed',
        message:
          'MCP client for `broken` failed to start: MCP startup failed: handshaking with MCP server failed: connection closed: initialize response',
      },
    ])
})

it('drops a failure still being checked once a later status for the server comes, as after a sign-in', async () => {
  const codex = setUp(() => 'authenticationRequired')
  codex.mcp.expect([stdio('notes')])

  codex.started('notes', 'failed')
  codex.started('notes', 'ready')
  await codex.answer('notes')
  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })

  expect(codex.statuses.map(status => status.status)).toEqual(['connected'])
})
