import type {Database} from '#modules/database/main'
import type {FinishedReply} from '#modules/turns/main'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {DownloadProgress, ProviderId} from '@uz/contract/providers'
import type {RunFailure} from '@uz/contract/turns'

import {openDatabase} from '#modules/database/main'
import {SIGN_IN_CANCELED, signInFailed} from '@uz/contract/providers'
import path from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'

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
let signOuts: ProviderId[]
let signOutFails: string | null
let runningReplies: Map<ProviderId, number>
let stopped: {provider: ProviderId; why: RunFailure}[]
let removedFiles: ProviderId[]
let removeFails: boolean
let download: ReturnType<typeof Promise.withResolvers<void>>
let downloadProgress: DownloadProgress[]
let downloadSignals: AbortSignal[]
let downloads: ProviderId[]
let clock: Date
let usageReads: ProviderId[]
let usageReadFails: string | null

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
      signOut: async (provider, vendorProgram) => {
        expect(vendorProgram).toEqual(request)
        signOuts.push(provider)

        if (signOutFails) throw new Error(signOutFails)
      },
      readUsage: async (provider, vendorProgram) => {
        expect(vendorProgram).toEqual(request)
        usageReads.push(provider)

        if (usageReadFails) throw new Error(usageReadFails)
      },
    },
    replies: {
      runningOn: provider => runningReplies.get(provider) ?? 0,
      stopAllOn: (provider, why) => {
        stopped.push({provider, why})
        runningReplies.delete(provider)
      },
    },
    removeFiles: async provider => {
      removedFiles.push(provider)

      if (removeFails) throw new Error('EBUSY')
    },
    async *downloadProgram(provider, signal) {
      downloads.push(provider)
      downloadSignals.push(signal)
      yield* downloadProgress
      await download.promise
    },
    publish: event => published.push(event),
    requestFor: provider => (requestable.has(provider) ? request : null),
    openExternal: page => opened.push(page),
    now: () => clock,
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
  signOuts = []
  signOutFails = null
  runningReplies = new Map()
  stopped = []
  removedFiles = []
  removeFails = false
  download = Promise.withResolvers()
  downloadProgress = []
  downloadSignals = []
  downloads = []
  clock = new Date('2026-10-21T12:00:00.000Z')
  usageReads = []
  usageReadFails = null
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
      signedOutBy: null,
      program: null,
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
    signedOutBy: null,
    program: null,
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
    signedOutBy: null,
    program: null,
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
    signedOutBy: null,
    program: null,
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
    heard: false,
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

it('asks a connected Provider for its Models, to probe its Sandbox and to read its usage unasked, and says it is ready, once connected and whenever its host is ready', () => {
  const connections = setUp()
  connections.connect('claude')
  connections.applyHostStatus('claude', 'ready')

  const asked = [
    ...['models.list', 'sandbox.probe'].map(type => ({
      provider: 'claude',
      command: {type, vendorProgram: request},
    })),
    {
      provider: 'claude',
      command: {
        type: 'usage.read',
        requestId: expect.any(String),
        vendorProgram: request,
        asked: false,
      },
    },
  ]

  expect(sent.map(({command}) => command.type)).toEqual(['sign-in.start'])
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

const fiveHour = {
  id: 'five-hour',
  minutes: 300,
  model: null,
  usedPercent: 40,
  resetsAt: '2026-10-21T15:00:00.000Z',
}

const weekly = {
  id: 'weekly',
  minutes: 10_080,
  model: null,
  usedPercent: 12,
  resetsAt: '2026-10-25T09:00:00.000Z',
}

const fableWeekly = {
  id: 'weekly-fable',
  minutes: 10_080,
  model: 'Fable',
  usedPercent: 70,
  resetsAt: '2026-10-25T09:00:00.000Z',
}

const fullRead = {partial: false, onCredits: false, readable: true}

describe('usage', () => {
  it('keeps the last usage a Provider reported through a relaunch, a full read replacing every window', () => {
    const connections = setUp()
    connected(connections)
    connections.applyUsage('claude', {...fullRead, windows: [fiveHour, weekly]})
    clock = new Date('2026-10-21T12:05:00.000Z')

    connections.applyUsage('claude', {
      ...fullRead,
      windows: [weekly],
      onCredits: true,
    })

    const usage = {
      windows: [weekly],
      onCredits: true,
      readable: true,
      updatedAt: '2026-10-21T12:05:00.000Z',
    }

    expect(published.at(-1)).toEqual({
      type: 'USAGE_UPDATED',
      provider: 'claude',
      usage,
    })
    expect(setUp().snapshot().usage).toEqual({claude: usage, chatgpt: null})
  })

  it('replaces only the windows a Turn’s report names, keeping the rest', () => {
    const connections = setUp()
    connected(connections)
    connections.applyUsage('claude', {
      ...fullRead,
      windows: [fiveHour, weekly, fableWeekly],
    })
    clock = new Date('2026-10-21T12:05:00.000Z')
    const fuller = {...fiveHour, usedPercent: 55}

    connections.applyUsage('claude', {
      ...fullRead,
      partial: true,
      windows: [fuller],
    })

    expect(connections.snapshot().usage.claude).toEqual({
      windows: [fuller, weekly, fableWeekly],
      onCredits: false,
      readable: true,
      updatedAt: '2026-10-21T12:05:00.000Z',
    })
  })

  it('drops the per-Model windows once the Provider can’t be read on demand, without counting that as fresh figures', () => {
    const connections = setUp()
    connected(connections)
    connections.applyUsage('claude', {
      ...fullRead,
      windows: [fiveHour, fableWeekly],
      onCredits: true,
    })
    clock = new Date('2026-10-21T12:05:00.000Z')

    connections.applyUsage('claude', {
      partial: true,
      windows: [],
      onCredits: false,
      readable: false,
    })

    expect(connections.snapshot().usage.claude).toEqual({
      windows: [fiveHour],
      onCredits: false,
      readable: false,
      updatedAt: '2026-10-21T12:00:00.000Z',
    })
  })

  it('ignores a report from a Provider that isn’t connected', () => {
    const connections = setUp()
    connections.connect('claude')

    connections.applyUsage('claude', {...fullRead, windows: [fiveHour]})

    expect(published.map(({type}) => type)).not.toContain('USAGE_UPDATED')
    expect(connections.snapshot().usage.claude).toBeNull()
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
  heard: false,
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
    signedOutBy: 'expiry',
    program: null,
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

  expect(sent.at(-4)).toEqual({
    provider: 'claude',
    command: {type: 'sign-in.start', request},
  })
  expect(connections.signedOut('claude')).toBe(false)
  expect(connections.readyProviders()).toEqual(['claude'])
  expect(setUp().snapshot().providers[0]).toMatchObject({
    account: otherAccount,
  })
})

it('drops the last account’s usage when signing in again as another account, and keeps it for the same one', () => {
  const connections = signedOut()
  connections.applyUsage('claude', {...fullRead, windows: [fiveHour]})
  connections.connect('claude')
  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account,
  })

  expect(connections.snapshot().usage.claude).not.toBeNull()

  connections.replyFinished(signedOutReply)
  connections.connect('claude')
  connections.applySignInUpdate('claude', {
    type: 'SIGN_IN_FINISHED',
    outcome: 'connected',
    account: otherAccount,
  })

  expect(connections.snapshot().usage.claude).toBeNull()
  expect(published).toContainEqual({
    type: 'USAGE_UPDATED',
    provider: 'claude',
    usage: null,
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

function ready(connections: ReturnType<typeof setUp>) {
  connected(connections)
  connections.applyHostStatus('claude', 'ready')
  published = []
}

function lastStatus() {
  return published.findLast(event => event.type === 'PROVIDER_STATUS')
}

describe('refreshing usage', () => {
  it('reads it through the Provider’s host, saying in plain words when the read fails', async () => {
    const connections = setUp()
    ready(connections)

    await connections.refreshUsage('claude')

    expect(usageReads).toEqual(['claude'])

    usageReadFails = 'Claude took too long to answer.'

    await expect(connections.refreshUsage('claude')).rejects.toThrow(
      'Couldn’t refresh Claude’s usage: Claude took too long to answer.'
    )
  })

  it('is refused while its host isn’t ready, and for a Provider that isn’t signed in', async () => {
    const connections = setUp()

    await expect(connections.refreshUsage('claude')).rejects.toThrow(
      'Claude isn’t signed in.'
    )

    ready(connections)
    connections.applyHostStatus('claude', 'restarting')

    await expect(connections.refreshUsage('claude')).rejects.toThrow(
      'Claude isn’t running, so its usage can’t be refreshed now.'
    )

    connections.applyHostStatus('claude', 'ready')
    connections.replyFinished(signedOutReply)

    await expect(connections.refreshUsage('claude')).rejects.toThrow(
      'Claude isn’t signed in.'
    )
    expect(usageReads).toEqual([])
  })
})

describe('signing out', () => {
  it('stops the Provider’s Replies, signs its program out and keeps it set up, through a relaunch', async () => {
    const connections = setUp()
    ready(connections)
    runningReplies.set('claude', 2)

    expect(connections.runningReplies('claude')).toBe(2)

    await connections.signOut('claude')

    expect(stopped).toEqual([
      {
        provider: 'claude',
        why: {
          code: 'provider-signed-out',
          message: 'Stopped: you signed out of Claude',
        },
      },
    ])
    expect(signOuts).toEqual(['claude'])
    expect(running).toEqual(new Set(['claude']))
    expect(lastStatus()).toMatchObject({
      status: 'signed-out',
      account,
      signedOutBy: 'user',
    })
    expect(setUp().snapshot().providers[0]).toMatchObject({
      status: 'signed-out',
      signedOutBy: 'user',
    })
  })

  it('stays connected when the program can’t sign out', async () => {
    const connections = setUp()
    ready(connections)
    signOutFails = 'Logout failed.'

    await expect(connections.signOut('claude')).rejects.toThrow(
      'Couldn’t sign out of Claude: Logout failed.'
    )
    expect(connections.snapshot().providers[0]).toMatchObject({
      status: 'ready',
      signedOutBy: null,
    })
  })

  it('is refused while its host isn’t ready, stopping no Reply', async () => {
    const connections = setUp()
    ready(connections)
    connections.applyHostStatus('claude', 'restarting')
    runningReplies.set('claude', 1)

    await expect(connections.signOut('claude')).rejects.toThrow(
      'Claude isn’t running, so it can’t sign out now.'
    )
    expect(stopped).toEqual([])
    expect(signOuts).toEqual([])
  })

  it('is refused for a Provider that isn’t signed in', async () => {
    const connections = setUp()

    await expect(connections.signOut('claude')).rejects.toThrow(
      'Claude isn’t signed in.'
    )

    connected(connections)
    connections.replyFinished({
      provider: 'claude',
      treeId: 't',
      replyId: 'r',
      status: 'failed',
      model: 'm',
      failure: {code: 'signed-out', message: 'Expired.'},
      heard: false,
    })

    await expect(connections.signOut('claude')).rejects.toThrow(
      'Claude isn’t signed in.'
    )
    expect(signOuts).toEqual([])
  })

  it('says an expired sign-in expired', () => {
    const connections = setUp()
    connected(connections)

    connections.replyFinished({
      provider: 'claude',
      treeId: 't',
      replyId: 'r',
      status: 'failed',
      model: 'm',
      failure: {code: 'signed-out', message: 'Expired.'},
      heard: false,
    })

    expect(lastStatus()).toMatchObject({
      status: 'signed-out',
      signedOutBy: 'expiry',
    })
  })
})

describe('removing a Provider', () => {
  it('stops its Replies, signs out, stops its host, deletes its files and forgets it', async () => {
    const connections = setUp()
    ready(connections)
    connections.applyModels('claude', [
      {
        id: 'fake',
        name: 'Fake',
        isDefault: true,
        resolvesTo: null,
        needsAppUpdate: false,
      },
    ])
    connections.applyUsage('claude', {...fullRead, windows: [fiveHour]})
    runningReplies.set('claude', 1)

    await connections.remove('claude')

    expect(stopped).toEqual([
      {
        provider: 'claude',
        why: {
          code: 'provider-removed',
          message: 'Stopped: you removed Claude',
        },
      },
    ])
    expect(signOuts).toEqual(['claude'])
    expect(running.size).toBe(0)
    expect(removedFiles).toEqual(['claude'])
    expect(published).toContainEqual({
      type: 'MODELS_CHANGED',
      provider: 'claude',
      models: [],
    })
    expect(published).toContainEqual({
      type: 'USAGE_UPDATED',
      provider: 'claude',
      usage: null,
    })
    expect(lastStatus()).toEqual({
      type: 'PROVIDER_STATUS',
      provider: 'claude',
      status: 'not-connected',
      account: null,
      capabilities: null,
      sandbox: null,
      signedOutBy: null,
      program: null,
    })
    expect(setUp().snapshot()).toMatchObject({
      providers: [{status: 'not-connected'}, {}],
      usage: {claude: null},
    })
  })

  it('still removes a Provider whose program can’t sign out, and signs out an expired one too', async () => {
    const connections = setUp()
    ready(connections)
    signOutFails = 'Offline.'

    await connections.remove('claude')

    expect(connections.snapshot().providers[0]?.status).toBe('not-connected')

    connected(connections)
    connections.replyFinished({
      provider: 'claude',
      treeId: 't',
      replyId: 'r',
      status: 'failed',
      model: 'm',
      failure: {code: 'signed-out', message: 'Expired.'},
      heard: false,
    })
    signOuts = []

    await connections.remove('claude')

    expect(signOuts).toEqual(['claude'])
    expect(removedFiles).toEqual(['claude', 'claude'])
  })

  it('cancels a sign-in under way', async () => {
    const connections = setUp()
    connections.connect('claude')

    await connections.remove('claude')

    expect(published.at(-1)).toMatchObject({type: 'PROVIDER_STATUS'})
    expect(published).toContainEqual({
      type: 'SIGN_IN_FINISHED',
      provider: 'claude',
      outcome: 'canceled',
    })
    expect(connections.snapshot().signIn).toBeNull()
    expect(running.size).toBe(0)
  })

  it('cancels a download under way, deleting its files once it stops', async () => {
    const connections = setUp()
    ready(connections)
    const {finished} = connections.downloadAgain('claude')

    const removed = connections.remove('claude')

    await expect.poll(() => downloadSignals[0]?.aborted).toBe(true)
    expect(removedFiles).toEqual([])

    download.resolve()
    await removed
    await finished

    expect(removedFiles).toEqual(['claude'])
    expect(running.size).toBe(0)
    expect(connections.snapshot().providers[0]).toMatchObject({
      status: 'not-connected',
      program: null,
    })
  })

  it('reports files it couldn’t delete once it has forgotten the Provider', async () => {
    const connections = setUp()
    ready(connections)
    removeFails = true

    await expect(connections.remove('claude')).rejects.toThrow(
      'Claude is removed, but some of its files couldn’t be deleted: EBUSY'
    )
    expect(connections.snapshot().providers[0]?.status).toBe('not-connected')
  })
})

function wontStart(connections: ReturnType<typeof setUp>) {
  connections.replyFinished({
    provider: 'claude',
    treeId: 't',
    replyId: 'r',
    status: 'failed',
    model: 'm',
    failure: {code: 'program-wont-start', message: 'Claude couldn’t start.'},
    heard: false,
  })
}

describe('a program that won’t start', () => {
  it('is reported once a Reply finds it, and refuses Replies', () => {
    const connections = setUp()
    ready(connections)

    wontStart(connections)

    expect(lastStatus()).toMatchObject({program: {state: 'wont-start'}})
    expect(connections.wontStart('claude')).toBe(true)
    expect(connections.wontStart('chatgpt')).toBe(false)
  })

  it('is downloaded again with its host stopped, reporting progress, then starts its host again', async () => {
    const connections = setUp()
    ready(connections)
    wontStart(connections)
    downloadProgress = [{receivedBytes: 50, totalBytes: 100}]

    const {finished} = connections.downloadAgain('claude')

    expect(running.size).toBe(0)
    expect(lastStatus()).toMatchObject({
      program: {state: 'downloading', progress: null},
    })
    expect(connections.wontStart('claude')).toBe(true)

    download.resolve()
    await finished

    expect(published).toContainEqual(
      expect.objectContaining({
        type: 'PROVIDER_STATUS',
        program: {
          state: 'downloading',
          progress: {receivedBytes: 50, totalBytes: 100},
        },
      })
    )
    expect(downloads).toEqual(['claude'])
    expect(running).toEqual(new Set(['claude']))
    expect(lastStatus()).toMatchObject({program: null})
    expect(connections.wontStart('claude')).toBe(false)
  })

  it('still won’t start when a fresh copy fails too, or its host keeps crashing', async () => {
    const connections = setUp()
    ready(connections)
    download.resolve()

    await connections.downloadAgain('claude').finished
    wontStart(connections)

    expect(lastStatus()).toMatchObject({program: {state: 'still-wont-start'}})

    await connections.downloadAgain('claude').finished
    connections.applyHostStatus('claude', 'failed')

    expect(lastStatus()).toMatchObject({
      status: 'failed',
      program: {state: 'still-wont-start'},
    })
  })

  it('won’t start as before, with a fresh copy to download, once a fresh copy has run', async () => {
    const connections = setUp()
    ready(connections)
    download.resolve()

    await connections.downloadAgain('claude').finished
    connections.replyFinished({
      provider: 'claude',
      treeId: 't',
      replyId: 'r',
      status: 'complete',
      model: 'm',
      failure: null,
      heard: false,
    })
    wontStart(connections)

    expect(lastStatus()).toMatchObject({program: {state: 'wont-start'}})
  })

  it('won’t start as before once a fresh copy was heard, though its Reply didn’t complete', async () => {
    const connections = setUp()
    ready(connections)
    download.resolve()

    await connections.downloadAgain('claude').finished
    connections.replyFinished({
      provider: 'claude',
      treeId: 't',
      replyId: 'r',
      status: 'stopped',
      model: 'm',
      failure: null,
      heard: true,
    })
    wontStart(connections)

    expect(lastStatus()).toMatchObject({program: {state: 'wont-start'}})
  })

  it('reports a download that fails and starts its host again', async () => {
    const connections = setUp()
    ready(connections)
    download.reject(new Error('The download answered 503.'))

    await connections.downloadAgain('claude').finished

    expect(lastStatus()).toMatchObject({
      program: {
        state: 'download-failed',
        message: 'The download answered 503.',
      },
    })
    expect(running).toEqual(new Set(['claude']))
  })

  it('is refused while the Provider’s Replies run or it isn’t connected', () => {
    const connections = setUp()

    expect(() => connections.downloadAgain('claude')).toThrow(
      'Claude isn’t connected.'
    )

    ready(connections)
    runningReplies.set('claude', 1)

    expect(() => connections.downloadAgain('claude')).toThrow(
      'Stop Claude’s Replies first.'
    )
    expect(downloads).toEqual([])
  })
})
