import type {McpCheckDeps} from './mcp-check'
import type {McpServerStatus, Options} from '@anthropic-ai/claude-agent-sdk'
import type {HostMcpServerStatus, McpCheckRequest} from '@uz/contract/host'

import {fakeStore} from '#modules/test-store/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {createClaudeDriver} from './main'
import {readMcpStatus} from './mcp-check'

type Listed = Pick<McpServerStatus, 'name' | 'status' | 'error'>

const request: McpCheckRequest = {
  servers: [
    {
      id: 'linear',
      transport: {type: 'http', url: 'https://mcp.linear.app/mcp', headers: {}},
    },
    {
      id: 'notes',
      transport: {type: 'stdio', command: 'notes-mcp', args: [], env: {}},
    },
  ],
  vendorProgram: {
    program: {
      path: '/claude',
      build: {url: 'https://x.test/', sha256: '', size: 0},
    },
    configDir: '/claude-config',
  },
}

/**
 * A `claude` that answers each status read with the next list, the last for
 * good.
 */
function fakeClaude(reads: Listed[][]) {
  const left = [...reads]
  const seen = {options: null as Options | null, reads: 0, exited: false}
  const ended = Promise.withResolvers<IteratorResult<never>>()
  let closed = false

  const running = fromPartial<ReturnType<McpCheckDeps['query']>>({
    async mcpServerStatus() {
      seen.reads++

      return (left.length > 1 ? left.shift() : left[0]) ?? []
    },
    close() {
      closed = true
      ended.resolve({done: true, value: undefined})
    },
    async return() {
      seen.exited = closed

      return {done: true, value: undefined}
    },
    async next() {
      return ended.promise
    },
    [Symbol.asyncIterator]() {
      return this
    },
  })

  function query({options}: Parameters<McpCheckDeps['query']>[0]) {
    seen.options = options

    return running
  }

  return {query, seen}
}

async function readAll(
  claude: ReturnType<typeof fakeClaude>,
  timeoutMs: number
) {
  const told: Listed[][] = []

  await readMcpStatus(
    {query: claude.query, env: {}, timeoutMs, pollMs: 1},
    request,
    settled => told.push(settled)
  )

  return told
}

it('opens claude with the servers and no tools, gives each server’s status once it settles, then closes claude once none is pending', async () => {
  const claude = fakeClaude([
    [{name: 'linear', status: 'pending'}],
    [
      {name: 'linear', status: 'needs-auth'},
      {name: 'notes', status: 'pending'},
    ],
    [
      {name: 'linear', status: 'needs-auth'},
      {name: 'notes', status: 'failed', error: 'spawn notes-mcp ENOENT'},
    ],
  ])

  const told = await readAll(claude, 60_000)

  expect(claude.seen.options).toMatchObject({
    tools: [],
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {
      linear: {type: 'http', url: 'https://mcp.linear.app/mcp'},
      notes: {type: 'stdio', command: 'notes-mcp'},
    },
    env: {CLAUDE_CONFIG_DIR: '/claude-config'},
  })
  expect(told).toEqual([
    [{name: 'linear', status: 'needs-auth'}],
    [{name: 'notes', status: 'failed', error: 'spawn notes-mcp ENOENT'}],
  ])
  expect(claude.seen.reads).toBe(3)
  expect(claude.seen.exited).toBe(true)
})

it('gives the servers settled by the time it is up, leaving out one still pending, and closes claude', async () => {
  const claude = fakeClaude([
    [
      {name: 'linear', status: 'needs-auth'},
      {name: 'notes', status: 'pending'},
    ],
  ])

  expect(await readAll(claude, 0)).toEqual([
    [{name: 'linear', status: 'needs-auth'}],
  ])
  expect(claude.seen.exited).toBe(true)
})

it('reports the status of the servers checked, needs-auth as needing a sign-in, leaving out the account’s connectors', async () => {
  const claude = fakeClaude([
    [
      {name: 'linear', status: 'needs-auth'},
      {name: 'notes', status: 'connected'},
      {name: 'claude.ai Gmail', status: 'connected'},
    ],
  ])

  const driver = createClaudeDriver({
    store: fakeStore().client,
    query: claude.query,
    hasDeveloperTools: async () => true,
  })

  const statuses: HostMcpServerStatus[] = []
  driver.onMcpServerStatus(status => statuses.push(status))

  await driver.checkMcpServers(request)

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'linear', status: 'needs-sign-in'},
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'connected'},
  ])
  expect(claude.seen.exited).toBe(true)
})
