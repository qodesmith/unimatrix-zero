import type {McpCheckDeps} from './mcp-check'
import type {McpServerStatus, Options} from '@anthropic-ai/claude-agent-sdk'
import type {HostMcpServerStatus, McpCheckRequest} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {fakeStore} from '#modules/test-store/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {createClaudeDriver} from './main'
import {readMcpStatus} from './mcp-check'

type Listed = Pick<McpServerStatus, 'name' | 'status' | 'error'>

const linear: McpServerConfig = {
  id: 'linear',
  transport: {type: 'http', url: 'https://mcp.linear.app/mcp', headers: {}},
}

const request: McpCheckRequest = {
  servers: [
    linear,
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

function fakeRunning(reads: (Listed[] | Promise<Listed[]>)[]) {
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

  return {running, seen}
}

/** Each `claude` started gets the next of `runs`. */
function fakeClaudes(...runs: ReturnType<typeof fakeRunning>[]) {
  const left = [...runs]

  function query({options}: Parameters<McpCheckDeps['query']>[0]) {
    const run = left.shift()

    if (!run) throw new Error('No claude left to start.')

    run.seen.options = options

    return run.running
  }

  return query
}

function fakeClaude(reads: (Listed[] | Promise<Listed[]>)[]) {
  const run = fakeRunning(reads)

  return {query: fakeClaudes(run), seen: run.seen}
}

function driverOn(query: McpCheckDeps['query']) {
  const driver = createClaudeDriver({
    store: fakeStore().client,
    query,
    hasDeveloperTools: async () => true,
  })

  const statuses: HostMcpServerStatus[] = []
  driver.onMcpServerStatus(status => statuses.push(status))

  return {driver, statuses}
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

  const {driver, statuses} = driverOn(claude.query)

  await driver.checkMcpServers(request)

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'linear', status: 'needs-sign-in'},
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'connected'},
  ])
  expect(claude.seen.exited).toBe(true)
})

it('drops a check’s status for a server signed in to while the check ran', async () => {
  const read = Promise.withResolvers<Listed[]>()
  const check = fakeRunning([read.promise])
  const signIn = fakeRunning([[{name: 'linear', status: 'connected'}]])
  const {driver, statuses} = driverOn(fakeClaudes(check, signIn))

  const checked = driver.checkMcpServers(request)

  await driver.mcpSignIn(
    {server: linear, vendorProgram: request.vendorProgram},
    () => undefined,
    new AbortController().signal
  )
  read.resolve([
    {name: 'linear', status: 'needs-auth'},
    {name: 'notes', status: 'connected'},
  ])
  await checked

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'linear', status: 'connected'},
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'connected'},
  ])
})

it('drops an older check’s status for a server a newer check started on, and keeps it for the others', async () => {
  const read = Promise.withResolvers<Listed[]>()
  const older = fakeRunning([read.promise])
  const newer = fakeRunning([[{name: 'linear', status: 'connected'}]])
  const {driver, statuses} = driverOn(fakeClaudes(older, newer))

  const checked = driver.checkMcpServers(request)

  await driver.checkMcpServers({
    ...request,
    servers: [linear],
  })
  read.resolve([
    {name: 'linear', status: 'needs-auth'},
    {name: 'notes', status: 'failed', error: 'spawn notes-mcp ENOENT'},
  ])
  await checked

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'linear', status: 'connected'},
    {
      type: 'MCP_SERVER_STATUS',
      serverId: 'notes',
      status: 'failed',
      message: 'spawn notes-mcp ENOENT',
    },
  ])
})

it('reports each server not yet settled as failed when claude stops during the check', async () => {
  const exited = Promise.reject<Listed[]>(new Error('claude exited'))
  exited.catch(() => undefined)

  const {driver, statuses} = driverOn(
    fakeClaude([
      [
        {name: 'linear', status: 'needs-auth'},
        {name: 'notes', status: 'pending'},
      ],
      exited,
    ]).query
  )

  await driver.checkMcpServers(request)

  expect(statuses).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'linear', status: 'needs-sign-in'},
    {
      type: 'MCP_SERVER_STATUS',
      serverId: 'notes',
      status: 'failed',
      message: 'Claude stopped before it could check this server.',
    },
  ])
})
