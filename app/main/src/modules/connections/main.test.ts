import type {Database} from '#modules/database/main'
import type {FinishedReply} from '#modules/turns/main'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {openDatabase} from '#modules/database/main'
import {SIGN_IN_CANCELED, signInFailed} from '@uz/contract/providers'
import path from 'node:path'
import {beforeEach, expect, it} from 'vitest'

import {createConnections} from './main'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

const request = {program: null, configDir: '/data/providers/claude'}

const url = 'https://claude.com/cai/oauth/authorize?code=true&state=s'

const account = {email: 'sam@example.com', plan: 'Max'}

const capabilities = {
  pdfAttachments: true,
  mcpOAuth: true,
  sseMcp: false,
  sessionFromTranscript: true,
}

let db: Database
let published: AppEvent[]
let sent: {provider: ProviderId; command: HostCommand}[]
let running: Set<ProviderId>
let opened: string[]
let reachable: boolean
let requestable: Set<ProviderId>
let readied: ProviderId[]

function setUp() {
  return createConnections({
    db,
    hosts: {
      connect: provider => running.add(provider),
      send: (provider, command) => {
        if (!reachable) throw new Error('The host is not running.')

        sent.push({provider, command})
      },
      stop: provider => running.delete(provider),
    },
    publish: event => published.push(event),
    requestFor: provider => (requestable.has(provider) ? request : null),
    openExternal: page => opened.push(page),
    now: () => new Date('2026-10-21T12:00:00.000Z'),
    onReady: provider => readied.push(provider),
  })
}

beforeEach(() => {
  db = openDatabase({file: ':memory:', migrationsFolder})
  published = []
  sent = []
  running = new Set()
  opened = []
  reachable = true
  requestable = new Set(['claude'])
  readied = []
})

function connected(connections: ReturnType<typeof setUp>) {
  connections.connect('claude')
  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account,
  })
}

it('starts the Provider’s host and asks it to connect', () => {
  const connections = setUp()

  connections.connect('claude')

  expect(running).toEqual(new Set(['claude']))
  expect(sent).toEqual([
    {provider: 'claude', command: {type: 'sign-in.start', request}},
  ])
  expect(published).toEqual([
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'get-ready'},
  ])
})

it('connects one Provider at a time', () => {
  const connections = setUp()
  connections.connect('claude')

  expect(() => connections.connect('chatgpt')).toThrow(
    'You can connect ChatGPT once Claude is done.'
  )
})

it('refuses a Provider that can’t be connected here', () => {
  expect(() => setUp().connect('chatgpt')).toThrow('can’t be connected')
  expect(running.size).toBe(0)
})

it('saves the account once connected and reports the Provider’s status', () => {
  const connections = setUp()
  connections.connect('claude')
  connections.applyHostStatus('claude', 'ready')

  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account,
  })

  expect(published.slice(-2)).toEqual([
    {
      type: 'SIGN_IN_FINISHED',
      provider: 'claude',
      outcome: 'connected',
      account,
    },
    {
      type: 'PROVIDER_STATUS',
      provider: 'claude',
      status: 'ready',
      account,
      capabilities: null,
      sandbox: null,
    },
  ])
  expect(connections.snapshot()).toMatchObject({
    providers: [
      {provider: 'claude', status: 'ready', account},
      {status: 'not-connected'},
    ],
    signIn: null,
  })
  expect(running).toEqual(new Set(['claude']))
})

it('remembers connected Providers and starts their hosts next time', () => {
  connected(setUp())
  running.clear()

  const next = setUp()
  next.startConnected()

  expect(running).toEqual(new Set(['claude']))
  expect(next.snapshot().providers[0]).toEqual({
    provider: 'claude',
    status: 'starting',
    account,
    capabilities: null,
    sandbox: null,
  })
})

it('stops the host again when connecting fails or is canceled', () => {
  for (const outcome of ['failed', 'canceled'] as const) {
    const connections = setUp()
    connections.connect('claude')

    connections.applySignInUpdate(
      'claude',
      outcome === 'failed'
        ? signInFailed('plan-refused', 'No Pro or Max plan.')
        : SIGN_IN_CANCELED
    )

    expect(running.size).toBe(0)
    expect(connections.snapshot().signIn).toBeNull()
    expect(published.at(-1)).toMatchObject({type: 'SIGN_IN_FINISHED', outcome})
  }
})

it('reports no capabilities and no Sandbox for a Provider whose sign-in was canceled after its host started', () => {
  const connections = setUp()
  connections.connect('claude')
  connections.applyCapabilities('claude', capabilities)
  connections.applySandbox('claude', {sandbox: {available: true}})
  connections.applyHostStatus('claude', 'ready')

  connections.applySignInUpdate('claude', SIGN_IN_CANCELED)

  expect(connections.snapshot().providers[0]).toEqual({
    provider: 'claude',
    status: 'not-connected',
    account: null,
    capabilities: null,
    sandbox: null,
  })
})

it('counts a Provider ready once it is connected and its host is ready, until the host restarts', () => {
  const connections = setUp()
  connections.connect('claude')
  connections.applyHostStatus('claude', 'ready')

  expect(connections.readyProviders()).toEqual([])

  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account,
  })

  expect(connections.readyProviders()).toEqual(['claude'])

  connections.applyHostStatus('claude', 'restarting')

  expect(connections.readyProviders()).toEqual([])
})

it('opens the sign-in page itself when the host asks, once', () => {
  const connections = setUp()
  connections.connect('claude')

  const step = {type: 'SIGN_IN_STEP', step: 'sign-in-page', url} as const
  connections.applySignInUpdate('claude', {...step, openPage: true})

  expect(opened).toEqual([url])
  expect(published.at(-1)).toEqual({...step, provider: 'claude'})
  expect(connections.snapshot().signIn).toEqual({...step, provider: 'claude'})
})

it('opens the sign-in page again and tells the host, which then takes a code', () => {
  const connections = setUp()
  connections.connect('claude')
  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_STEP',
    step: 'sign-in-page',
    url,
  })

  connections.openPage('claude')
  connections.submitCode('claude', 'code#s')
  connections.cancel('claude')

  expect(opened).toEqual([url])
  expect(sent.slice(1).map(({command}) => command)).toEqual([
    {type: 'sign-in.page-opened'},
    {type: 'sign-in.code', code: 'code#s'},
    {type: 'sign-in.cancel'},
  ])
})

it('fails connecting when the host crashes', () => {
  const connections = setUp()
  connections.connect('claude')

  connections.hostCrashed('claude')

  expect(running.size).toBe(0)
  expect(published.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    provider: 'claude',
    outcome: 'failed',
    failure: {reason: 'failed', message: 'Claude stopped unexpectedly.'},
  })
})

it('reports a connected Provider’s Sandbox once its host probes it, and its host as it restarts, keeping the capabilities and the Sandbox its host reported', () => {
  const connections = setUp()
  connected(connections)
  const sandbox = {available: false, reason: 'update-windows'} as const

  connections.applyCapabilities('claude', capabilities)
  connections.applyHostStatus('claude', 'ready')
  connections.applySandbox('claude', {sandbox})

  expect(published.at(-1)).toMatchObject({type: 'PROVIDER_STATUS', sandbox})

  connections.applyHostStatus('claude', 'restarting')

  expect(published.at(-1)).toEqual({
    type: 'PROVIDER_STATUS',
    provider: 'claude',
    status: 'restarting',
    account,
    capabilities,
    sandbox,
  })
  expect(connections.snapshot().providers).toMatchObject([
    {provider: 'claude', capabilities},
    {provider: 'chatgpt', capabilities: null},
  ])
})

it('ignores updates from a host that isn’t connecting', () => {
  const connections = setUp()

  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_STEP',
    step: 'check-plan',
  })

  expect(published).toEqual([])
})

const opus = {
  id: 'opus',
  name: 'Opus',
  isDefault: true,
  resolvesTo: 'claude-opus-5',
  needsAppUpdate: false,
}

const sonnet = {
  id: 'sonnet',
  name: 'Sonnet',
  isDefault: false,
  resolvesTo: null,
  needsAppUpdate: false,
}

function needingAppUpdate(model: string): FinishedReply {
  return {
    provider: 'claude',
    treeId: 't1',
    replyId: 'r1',
    status: 'failed',
    model,
    failure: {code: 'needs-app-update', message: 'Needs a newer version'},
  }
}

it('marks every saved Model resolving to the one a Reply that needs an app update was written on', () => {
  const connections = setUp()
  connected(connections)
  const latest = {...sonnet, id: 'default', resolvesTo: 'claude-opus-5'}
  connections.applyModels('claude', [latest, opus])

  connections.replyFinished(needingAppUpdate('claude-opus-5'))

  expect(setUp().snapshot().models.claude).toEqual([
    {...latest, needsAppUpdate: true},
    {...opus, needsAppUpdate: true},
  ])
})

it('keeps a Model marked as needing an app update when the Provider lists it again', () => {
  const connections = setUp()
  connected(connections)
  connections.applyModels('claude', [opus, sonnet])
  connections.replyFinished(needingAppUpdate('opus'))

  connections.applyModels('claude', [opus, sonnet])

  expect(published.at(-1)).toEqual({
    type: 'MODELS_CHANGED',
    provider: 'claude',
    models: [{...opus, needsAppUpdate: true}, sonnet],
  })
})

it('tells the window once a Reply’s own probe finds the Sandbox off, naming the Reply’s mode, and not when main’s probe does or the Sandbox runs', () => {
  const connections = setUp()
  connected(connections)
  const off = {available: false, reason: 'drive-out-of-reach'} as const

  connections.applySandbox('claude', {sandbox: off})
  connections.applySandbox('claude', {
    sandbox: {available: true},
    replyMode: 'supervised',
  })
  connections.applySandbox('claude', {sandbox: off, replyMode: 'auto'})

  expect(published.filter(({type}) => type === 'SANDBOX_OFF_AT_REPLY')).toEqual(
    [
      {
        type: 'SANDBOX_OFF_AT_REPLY',
        provider: 'claude',
        reason: 'drive-out-of-reach',
        permissionMode: 'auto',
      },
    ]
  )
})

it('asks a connected Provider for its Models and to probe its Sandbox, and says it is ready, once connected and whenever its host is ready', () => {
  const connections = setUp()
  connections.connect('claude')
  connections.applyHostStatus('claude', 'ready')

  const asked = ['models.list', 'sandbox.probe'].map(type => ({
    provider: 'claude',
    command: {type, vendorProgram: request},
  }))

  expect(sent).not.toContainEqual(asked[0])
  expect(sent).not.toContainEqual(asked[1])
  expect(readied).toEqual([])

  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account,
  })
  connections.applyHostStatus('claude', 'restarting')
  connections.applyHostStatus('claude', 'ready')

  expect(sent.slice(1)).toEqual([...asked, ...asked])
  expect(readied).toEqual(['claude', 'claude'])
})

it('skips asking for Models when the Provider can’t be connected here or its host can’t be reached', () => {
  const connections = setUp()
  connected(connections)
  sent = []

  requestable.clear()
  connections.applyHostStatus('claude', 'ready')
  requestable.add('claude')
  reachable = false

  expect(() => connections.applyHostStatus('claude', 'ready')).not.toThrow()
  expect(sent).toEqual([])
  expect(published.at(-1)).toMatchObject({
    type: 'PROVIDER_STATUS',
    status: 'ready',
  })
})

const otherAccount = {email: 'kim@example.com', plan: 'Pro'}

const signedOutReply: FinishedReply = {
  provider: 'claude',
  treeId: 't1',
  replyId: 'r1',
  status: 'failed',
  model: 'opus',
  failure: {code: 'signed-out', message: 'Failed to authenticate'},
}

function signedOut() {
  const connections = setUp()
  connected(connections)
  connections.applyHostStatus('claude', 'ready')
  connections.replyFinished(signedOutReply)

  return connections
}

it('marks a connected Provider signed out once a Reply finds its sign-in expired, through a relaunch and past its host reporting ready again', () => {
  const connections = signedOut()

  expect(published.at(-1)).toEqual({
    type: 'PROVIDER_STATUS',
    provider: 'claude',
    status: 'signed-out',
    account,
    capabilities: null,
    sandbox: null,
  })
  expect(connections.signedOut('claude')).toBe(true)
  expect(connections.readyProviders()).toEqual([])

  connections.applyHostStatus('claude', 'ready')

  expect(published.at(-1)).toMatchObject({status: 'signed-out'})
  expect(setUp().snapshot().providers[0]).toMatchObject({
    status: 'signed-out',
    account,
  })
})

it('leaves a Provider that isn’t connected unconnected when told its sign-in expired', () => {
  const connections = setUp()

  connections.replyFinished(signedOutReply)

  expect(connections.snapshot().providers[0]).toMatchObject({
    status: 'not-connected',
  })
  expect(published).toEqual([])
})

it('signs a signed-out Provider in again, as another account, and counts it ready', () => {
  const connections = signedOut()

  connections.connect('claude')
  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account: otherAccount,
  })

  expect(sent.at(-3)).toEqual({
    provider: 'claude',
    command: {type: 'sign-in.start', request},
  })
  expect(connections.signedOut('claude')).toBe(false)
  expect(connections.readyProviders()).toEqual(['claude'])
  expect(setUp().snapshot().providers[0]).toMatchObject({
    account: otherAccount,
  })
})

it('keeps a signed-out Provider’s host and account when signing in again is canceled', () => {
  const connections = signedOut()
  connections.connect('claude')

  connections.applySignInUpdate('claude', SIGN_IN_CANCELED)

  expect(running).toEqual(new Set(['claude']))
  expect(connections.snapshot().providers[0]).toMatchObject({
    status: 'signed-out',
    account,
  })
})

it('reports a host that restarts as restarting until it is ready again, and one that starts at launch as starting', () => {
  const connections = setUp()
  connected(connections)
  connections.applyHostStatus('claude', 'starting')

  expect(published.at(-1)).toMatchObject({status: 'starting'})

  connections.applyHostStatus('claude', 'ready')
  connections.applyHostStatus('claude', 'restarting')
  connections.applyHostStatus('claude', 'starting')

  expect(published.at(-1)).toMatchObject({status: 'restarting'})

  connections.applyHostStatus('claude', 'ready')

  expect(published.at(-1)).toMatchObject({status: 'ready'})
})
