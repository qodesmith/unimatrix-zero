import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {AppEvent} from '@uz/contract/events'
import type {McpCheckRequest} from '@uz/contract/host'
import type {McpServerDraft} from '@uz/contract/mcp-servers'

import {openDatabase, schema} from '#modules/database/main'
import {createTrees} from '#modules/trees/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {beforeEach, describe, expect, it, onTestFinished} from 'vitest'

import {
  createMcp,
  createMcpServerStatus,
  createMcpServers,
  mcpServerConfigs,
} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

let db: Database
let library: ReturnType<typeof createMcpServers>

beforeEach(() => {
  db = openDatabase({file: ':memory:', migrationsFolder})
  library = createMcpServers(db)
})

function local(name: string, command = 'npx'): McpServerDraft {
  return {name, transport: {type: 'stdio', command, args: [], env: {}}}
}

function remote(name: string, url: string): McpServerDraft {
  return {name, transport: {type: 'http', url, headers: {}}}
}

function newTree() {
  return createTrees(db).create(new Date(), 'Be kind.', DEFAULT_TREE_TOOLS)
}

describe('the library', () => {
  it('gives each added entry an id from its name that no other entry has, on in new Trees, and lists them oldest first', () => {
    library.add([local('GitHub')], new Date(2))

    const added = library.add(
      [local('GitHub'), local('GitHub'), remote('Linear', 'https://l.app')],
      new Date(1)
    )

    expect(added.map(entry => entry.id)).toEqual([
      'github-2',
      'github-3',
      'linear',
    ])
    expect(library.list().entries).toEqual([
      {...local('GitHub'), id: 'github-2', onInNewTrees: true},
      {...local('GitHub'), id: 'github-3', onInNewTrees: true},
      {...remote('Linear', 'https://l.app'), id: 'linear', onInNewTrees: true},
      {...local('GitHub'), id: 'github', onInNewTrees: true},
    ])
  })

  it('changes an entry’s name, server and “On in new Trees” under the same id, and answers null for one it doesn’t have', () => {
    const [entry] = library.add([local('GitHub')], new Date())
    const id = entry?.id ?? ''

    expect(
      library.update(id, remote('Work GitHub', 'https://gh.example'))
    ).toEqual({
      ...remote('Work GitHub', 'https://gh.example'),
      id: 'github',
      onInNewTrees: true,
    })
    expect(library.setOnInNewTrees(id, false)).toMatchObject({
      id: 'github',
      onInNewTrees: false,
    })
    expect(library.list().entries).toEqual([
      {
        ...remote('Work GitHub', 'https://gh.example'),
        id: 'github',
        onInNewTrees: false,
      },
    ])
    expect(library.update('gone', local('Gone'))).toBeNull()
    expect(library.setOnInNewTrees('gone', true)).toBeNull()
  })

  it('keeps each entry and each Tree’s switch under a UUIDv7 id, apart from the id the vendors know', () => {
    library.add([local('GitHub')], new Date())
    newTree()

    const uuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/

    for (const table of [schema.mcpServers, schema.treeMcpServers]) {
      expect(db.select().from(table).all()).toEqual([
        expect.objectContaining({
          id: expect.stringMatching(uuidV7),
          serverId: 'github',
        }),
      ])
    }
  })
})

describe('the servers on in a Tree', () => {
  it('are the entries on in new Trees when it was made, each passed as the library holds it now', () => {
    const [github, linear] = library.add(
      [local('GitHub'), remote('Linear', 'https://l.app')],
      new Date()
    )

    library.setOnInNewTrees(linear?.id ?? '', false)
    const tree = newTree()
    library.update(github?.id ?? '', local('GitHub', 'uvx'))

    expect(tree.mcpServerIds).toEqual(['github'])
    expect(mcpServerConfigs(db, tree.id)).toEqual([
      {
        id: 'github',
        transport: {type: 'stdio', command: 'uvx', args: [], env: {}},
      },
    ])
  })

  it('leave out an entry added after the Tree was made', () => {
    const tree = newTree()
    library.add([local('GitHub')], new Date())

    expect(mcpServerConfigs(db, tree.id)).toEqual([])
    expect(newTree().mcpServerIds).toEqual(['github'])
  })

  it('lose an entry once it is deleted, which answers the Trees it was on in, and null once gone', () => {
    library.add([local('GitHub'), local('Linear')], new Date())
    const first = newTree()
    const second = newTree()
    library.setOnInNewTrees('github', false)
    const without = newTree()

    expect(library.delete('github')).toEqual({
      treeIds: [first.id, second.id].toSorted(),
    })
    expect(mcpServerConfigs(db, first.id).map(config => config.id)).toEqual([
      'linear',
    ])
    expect(library.list().entries.map(entry => entry.id)).toEqual(['linear'])
    expect(library.delete('github')).toBeNull()
    expect(without.mcpServerIds).toEqual(['linear'])
  })
})

describe('each server’s status', () => {
  it('is told to every window as it comes, and the newest for each server on each Provider is kept', () => {
    const published: unknown[] = []
    const statuses = createMcpServerStatus(event => published.push(event))

    function status(
      provider: 'claude' | 'chatgpt',
      serverId: string,
      now: 'pending' | 'connected' | 'needs-sign-in'
    ) {
      const event = {
        type: 'MCP_SERVER_STATUS',
        provider,
        serverId,
        status: now,
      } as const

      statuses.apply(event)

      return event
    }

    const told = [
      status('claude', 'github', 'pending'),
      status('chatgpt', 'github', 'needs-sign-in'),
      status('claude', 'linear', 'pending'),
      status('claude', 'github', 'connected'),
    ]

    expect(published).toEqual(told)
    expect(statuses.list()).toEqual([told[3], told[1], told[2]])
  })

  it('is forgotten on every Provider for a server that is deleted', () => {
    const statuses = createMcpServerStatus(() => undefined)

    const linear = {
      type: 'MCP_SERVER_STATUS',
      provider: 'claude',
      serverId: 'linear',
      status: 'connected',
    } as const

    statuses.apply({...linear, serverId: 'github', status: 'failed'})
    statuses.apply({...linear, provider: 'chatgpt', serverId: 'github'})
    statuses.apply(linear)
    statuses.forget('github')

    expect(statuses.list()).toEqual([linear])
  })
})

describe('the programs local servers need', () => {
  it('are none until the login shell is read, then each bare program its PATH lacks, checked again at each ask and told to every window once read', async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-mcp-bin-'))
    onTestFinished(() => fs.rmSync(bin, {recursive: true, force: true}))
    fs.writeFileSync(path.join(bin, 'uvx'), '', {mode: 0o755})
    const published: AppEvent[] = []
    const {promise: environment, resolve} = Promise.withResolvers<Environment>()

    const mcp = createMcp({
      db,
      publish: event => published.push(event),
      home: bin,
      environment,
      platform: process.platform,
      vendorProgramFor: () => ({program: null, configDir: '/claude'}),
      signIn: async () => undefined,
      cancelSignIn: () => undefined,
      readyProviders: () => [],
      checkStatus: () => undefined,
    })

    const added = mcp.library.add(
      [
        local('GitHub'),
        local('Shell', '/no/such/sh'),
        remote('Linear', 'https://l.app'),
      ],
      new Date()
    )

    const linear = {
      type: 'MCP_SERVER_STATUS',
      provider: 'claude',
      serverId: 'linear',
      status: 'connected',
    } as const

    mcp.statusChanged(linear)

    expect(mcp.snapshot().missingPrograms).toEqual([])

    published.length = 0
    resolve({PATH: bin})
    await environment

    const missing = [{serverId: 'github', program: 'npx'}]

    expect(published).toEqual([
      {
        type: 'MCP_SERVERS_CHANGED',
        mcpServers: {entries: added},
        mcpServerStatus: [linear],
        missingPrograms: missing,
      },
    ])
    expect(mcp.snapshot().missingPrograms).toEqual(missing)

    mcp.library.update('github', local('GitHub', 'uvx'))

    expect(mcp.snapshot().missingPrograms).toEqual([])
  })
})

describe('the status check as a Provider is ready', () => {
  it('checks, in one batch on that Provider, each server switched on in some Tree', () => {
    const checks: {provider: string; request: McpCheckRequest}[] = []

    const mcp = createMcp({
      db,
      publish: () => undefined,
      home: os.tmpdir(),
      environment: Promise.resolve({}),
      platform: process.platform,
      vendorProgramFor: provider => ({
        program: null,
        configDir: `/${provider}`,
      }),
      signIn: async () => undefined,
      cancelSignIn: () => undefined,
      readyProviders: () => [],
      checkStatus: (provider, request) => checks.push({provider, request}),
    })

    const [github, , linear] = mcp.library.add(
      [local('GitHub'), local('Shell'), remote('Linear', 'https://l.app')],
      new Date()
    )

    mcp.library.setOnInNewTrees('shell', false)

    const trees = createTrees(db)
    trees.create(new Date(), 'Be kind.', DEFAULT_TREE_TOOLS)
    const other = trees.create(new Date(), 'Be kind.', DEFAULT_TREE_TOOLS)
    trees.setMcpServer(other.id, 'linear', false)

    mcp.providerReady('chatgpt')

    expect(checks).toEqual([
      {
        provider: 'chatgpt',
        request: {
          servers: [github, linear].map(entry => ({
            id: entry?.id,
            transport: entry?.transport,
          })),
          vendorProgram: {program: null, configDir: '/chatgpt'},
        },
      },
    ])
  })

  it('checks nothing with no server switched on in any Tree', () => {
    const checks: unknown[] = []

    const mcp = createMcp({
      db,
      publish: () => undefined,
      home: os.tmpdir(),
      environment: Promise.resolve({}),
      platform: process.platform,
      vendorProgramFor: () => ({program: null, configDir: '/claude'}),
      signIn: async () => undefined,
      cancelSignIn: () => undefined,
      readyProviders: () => [],
      checkStatus: (_provider, request) => checks.push(request),
    })

    mcp.library.add([local('GitHub')], new Date())
    mcp.providerReady('claude')

    expect(checks).toEqual([])
  })
})
