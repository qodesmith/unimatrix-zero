import type {McpSignInDeps} from './mcp-sign-in'
import type {McpServerStatus, Options} from '@anthropic-ai/claude-agent-sdk'
import type {HostMcpServerStatus, McpSignInRequest} from '@uz/contract/host'

import {fakeStore} from '#modules/test-store/main'
import {fromPartial} from '@total-typescript/shoehorn'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'

import {createClaudeDriver} from './main'
import {signInToMcpServer} from './mcp-sign-in'

const AUTH_URL = 'https://mcp.example.com/authorize?state=abc'

const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function signInRequest(): McpSignInRequest {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-mcp-sign-in-'))
  made.push(configDir)
  fs.writeFileSync(
    path.join(configDir, 'mcp-needs-auth-cache.json'),
    '{"remote":{"timestamp":1}}'
  )

  return {
    server: {
      id: 'remote',
      transport: {
        type: 'http',
        url: 'https://mcp.example.com/mcp',
        headers: {},
      },
    },
    vendorProgram: {
      program: {
        path: '/claude',
        build: {url: 'https://x.test/', sha256: '', size: 0},
      },
      configDir,
    },
  }
}

/**
 * A `claude` that answers each status read with the next of `statuses`, the
 * last one for good, and moves on to `afterSignIn` once asked to sign in.
 */
function fakeClaude(
  statuses: McpServerStatus['status'][],
  afterSignIn: McpServerStatus['status'][] = [],
  error?: string
) {
  let left = [...statuses]

  const seen = {
    options: null as Options | null,
    authenticated: [] as string[],
    closed: false,
    exited: false,
  }

  const ended = Promise.withResolvers<IteratorResult<never>>()

  const running = fromPartial<ReturnType<McpSignInDeps['query']>>({
    async mcpServerStatus() {
      const status = left.length > 1 ? left.shift() : left[0]

      return status ? [{name: 'remote', status, error}] : []
    },
    close() {
      seen.closed = true
      ended.resolve({done: true, value: undefined})
    },
    async return() {
      seen.exited = seen.closed

      return {done: true, value: undefined}
    },
    async next() {
      return ended.promise
    },
    [Symbol.asyncIterator]() {
      return this
    },
  })

  Object.assign(running, {
    async mcpAuthenticate(name: string) {
      seen.authenticated.push(name)
      left = [...afterSignIn]

      return {authUrl: AUTH_URL, requiresUserAction: true}
    },
  })

  function query({options}: Parameters<McpSignInDeps['query']>[0]) {
    seen.options = options

    return running
  }

  return {query, seen}
}

function deps(query: McpSignInDeps['query'], timeoutMs = 60_000) {
  return {query, env: {}, timeoutMs, pollMs: 1}
}

function cacheIn(request: McpSignInRequest) {
  return path.join(request.vendorProgram.configDir, 'mcp-needs-auth-cache.json')
}

it('opens claude with that server alone and no tools, opens the page it gives, resolves once the server connects, then closes claude and clears its needs-sign-in cache', async () => {
  const claude = fakeClaude(['pending', 'needs-auth'], ['pending', 'connected'])
  const request = signInRequest()
  const pages: string[] = []

  await signInToMcpServer(
    deps(claude.query),
    request,
    url => pages.push(url),
    new AbortController().signal
  )

  expect(claude.seen.options).toMatchObject({
    tools: [],
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {
      remote: {type: 'http', url: 'https://mcp.example.com/mcp', headers: {}},
    },
    env: {CLAUDE_CONFIG_DIR: request.vendorProgram.configDir},
  })
  expect(claude.seen.authenticated).toEqual(['remote'])
  expect(pages).toEqual([AUTH_URL])
  expect(claude.seen.exited).toBe(true)
  expect(fs.existsSync(cacheIn(request))).toBe(false)
})

it('resolves at once, with no page, for a server already connected', async () => {
  const claude = fakeClaude(['connected'])
  const pages: string[] = []

  await signInToMcpServer(
    deps(claude.query),
    signInRequest(),
    url => pages.push(url),
    new AbortController().signal
  )

  expect(claude.seen.authenticated).toEqual([])
  expect(pages).toEqual([])
})

it('reports the server connected once a sign-in works, and once it finds the server already connected', async () => {
  for (const claude of [
    fakeClaude(['needs-auth'], ['connected']),
    fakeClaude(['connected']),
  ]) {
    const driver = createClaudeDriver({
      store: fakeStore().client,
      query: claude.query,
      hasDeveloperTools: async () => true,
    })

    const statuses: HostMcpServerStatus[] = []
    driver.onMcpServerStatus(status => statuses.push(status))

    await driver.mcpSignIn(
      signInRequest(),
      () => undefined,
      new AbortController().signal
    )

    expect(statuses).toEqual([
      {type: 'MCP_SERVER_STATUS', serverId: 'remote', status: 'connected'},
    ])
  }
})

it('fails in plain words with claude’s reason when the server can’t be reached, before or after the page', async () => {
  const before = fakeClaude(['failed'], [], 'connect ECONNREFUSED')

  await expect(
    signInToMcpServer(
      deps(before.query),
      signInRequest(),
      () => undefined,
      new AbortController().signal
    )
  ).rejects.toThrow('Claude couldn’t reach this server: connect ECONNREFUSED')

  const after = fakeClaude(['needs-auth'], ['failed'], 'HTTP 500')
  const request = signInRequest()

  await expect(
    signInToMcpServer(
      deps(after.query),
      request,
      () => undefined,
      new AbortController().signal
    )
  ).rejects.toThrow('Claude couldn’t reach this server: HTTP 500')
  expect(after.seen.closed).toBe(true)
  expect(fs.existsSync(cacheIn(request))).toBe(false)
})

it('stops waiting when the user cancels, and when the time is up, closing claude', async () => {
  const canceled = fakeClaude(['needs-auth'])
  const cancel = new AbortController()

  await expect(
    signInToMcpServer(
      deps(canceled.query),
      signInRequest(),
      () => {
        cancel.abort()
      },
      cancel.signal
    )
  ).rejects.toThrow('The sign-in was canceled.')
  expect(canceled.seen.closed).toBe(true)

  const late = fakeClaude(['needs-auth'])

  await expect(
    signInToMcpServer(
      deps(late.query, 0),
      signInRequest(),
      () => undefined,
      new AbortController().signal
    )
  ).rejects.toThrow('The sign-in took too long. Try again.')
  expect(late.seen.closed).toBe(true)
})
