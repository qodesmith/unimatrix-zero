import type {HostProcess, HostStatus} from './main'
import type {
  HostCommand,
  OneShotFinished,
  PromptDropped,
  PromptRecorded,
  ReplyRecorded,
  SandboxProbed,
  SessionCutReport,
  SessionStoreRequest,
} from '@uz/contract/host'
import type {
  Capabilities,
  Model,
  ProviderId,
  SignInUpdate,
  UsageReport,
} from '@uz/contract/providers'
import type {ReplyEvent} from '@uz/contract/turns'

import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {
  ONE_SHOT_TIMEOUT_MS,
  RESTART_DELAYS_MS,
  SIGN_OUT_TIMEOUT_MS,
  STABLE_AFTER_MS,
  USAGE_READ_TIMEOUT_MS,
  createProviderHosts,
} from './main'

const capabilities = {
  pdfAttachments: true,
  mcpOAuth: true,
  sseMcp: false,
  sessionFromTranscript: true,
}

const hostReady = {
  type: 'HOST_READY',
  smallestModel: 'fake-small',
  capabilities,
}

const vendorProgram = {program: null, configDir: '/claude'}

const textDelta = {
  type: 'TEXT_DELTA',
  treeId: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
  replyId: '01a16096-00ae-7d3b-8205-6b76ddc26ce0',
  delta: 'Hi',
} as const

function fakeProcess() {
  const received: HostCommand[] = []
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- HostProcess hands main whatever the host sent
  const messageListeners: ((message: unknown) => void)[] = []
  const exitListeners: ((code: number) => void)[] = []
  let killed = false

  function crash(code = 1) {
    for (const listener of exitListeners) listener(code)
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- tests send malformed messages too
  function say(message: unknown) {
    for (const listener of messageListeners) listener(message)
  }

  const process: HostProcess = {
    post: command => received.push(command),
    onMessage: listener => messageListeners.push(listener),
    onExit: listener => exitListeners.push(listener),
    kill: () => {
      killed = true
      crash()
    },
  }

  return {process, received, say, crash, isKilled: () => killed}
}

let spawned: ReturnType<typeof fakeProcess>[]
let events: ReplyEvent[]
let recorded: ReplyRecorded[]
let promptsRecorded: PromptRecorded[]
let promptsDropped: PromptDropped[]
let sessionsCut: SessionCutReport[]
let storeRequests: SessionStoreRequest[]
let signInUpdates: SignInUpdate[]
let statuses: HostStatus[]
let crashes: {provider: ProviderId; code: number | null}[]
let modelLists: {provider: ProviderId; models: Model[]}[]
let sandboxes: {provider: ProviderId; probed: SandboxProbed}[]
let mcpStatuses: unknown[]
let usageReports: {provider: ProviderId; report: UsageReport}[]

let capabilityReports: {
  provider: ProviderId
  capabilities: Capabilities
  statusesBefore: HostStatus[]
}[]

function setUp(loginPath = Promise.withResolvers<string | null>().promise) {
  return createProviderHosts({
    loginPath,
    spawn: () => {
      const child = fakeProcess()
      spawned.push(child)

      return child.process
    },
    onReplyEvent: (_provider, event) => events.push(event),
    onPromptRecorded: (_provider, message) => promptsRecorded.push(message),
    onPromptDropped: (_provider, message) => promptsDropped.push(message),
    onSessionCut: (_provider, message) => sessionsCut.push(message),
    onReplyRecorded: (_provider, message) => recorded.push(message),
    onSignInUpdate: (_provider, update) => signInUpdates.push(update),
    onSessionStore: (_provider, request) => {
      storeRequests.push(request)

      if (request.op === 'load') throw new Error('The disk is full.')

      return null
    },
    onCapabilities: (provider, reported) =>
      capabilityReports.push({
        provider,
        capabilities: reported,
        statusesBefore: [...statuses],
      }),
    onStatus: (_provider, status) => statuses.push(status),
    onCrash: (provider, code) => crashes.push({provider, code}),
    onModels: (provider, models) => modelLists.push({provider, models}),
    onSandbox: (provider, probed) => sandboxes.push({provider, probed}),
    onUsage: (provider, report) => usageReports.push({provider, report}),
    onMcpServerStatus: status => mcpStatuses.push(status),
  })
}

function latest() {
  const child = spawned.at(-1)

  if (!child) throw new Error('No host was started')

  return child
}

beforeEach(() => {
  vi.useFakeTimers()
  spawned = []
  events = []
  recorded = []
  promptsRecorded = []
  promptsDropped = []
  sessionsCut = []
  storeRequests = []
  signInUpdates = []
  statuses = []
  crashes = []
  modelLists = []
  sandboxes = []
  mcpStatuses = []
  usageReports = []
  capabilityReports = []
})

afterEach(() => {
  vi.useRealTimers()
})

it('starts a host only when its Provider is connected, and only once', () => {
  const hosts = setUp()

  expect(spawned).toHaveLength(0)

  hosts.connect('claude')
  hosts.connect('claude')

  expect(spawned).toHaveLength(1)
})

it('is ready once the host says so', () => {
  const hosts = setUp()
  hosts.connect('claude')

  expect(hosts.ready('claude')).toBe(false)

  latest().say(hostReady)

  expect(hosts.ready('claude')).toBe(true)
})

it('passes on the capabilities a host says it has before reporting it ready, once', () => {
  const hosts = setUp()
  hosts.connect('chatgpt')

  latest().say(hostReady)
  latest().say(hostReady)

  expect(capabilityReports).toEqual([
    {provider: 'chatgpt', capabilities, statusesBefore: ['starting']},
  ])
})

it('tells each host it starts the login shell’s PATH once read, after a crash too, and never a host it has replaced', async () => {
  const {promise: loginPath, resolve} = Promise.withResolvers<string | null>()
  const hosts = setUp(loginPath)
  const told = {type: 'login-shell.path', path: '/usr/local/bin:/usr/bin'}

  hosts.connect('claude')
  const replaced = latest()
  replaced.crash()
  vi.advanceTimersByTime(RESTART_DELAYS_MS[0] ?? 0)
  const restarted = latest()
  resolve(told.path)
  await loginPath

  expect(replaced.received).toEqual([])
  expect(restarted.received).toEqual([told])

  restarted.crash()
  vi.advanceTimersByTime(RESTART_DELAYS_MS[1] ?? 0)
  hosts.connect('chatgpt')
  await loginPath

  expect(spawned.slice(2).map(child => child.received)).toEqual([
    [told],
    [told],
  ])
})

it('passes on the Models a host lists', () => {
  const hosts = setUp()
  hosts.connect('claude')

  const models = [
    {
      id: 'opus',
      name: 'Opus',
      isDefault: true,
      resolvesTo: null,
      needsAppUpdate: false,
    },
  ]

  latest().say({type: 'MODELS_CHANGED', models})

  expect(modelLists).toEqual([{provider: 'claude', models}])
  expect(events).toEqual([])
})

it('passes on what a host’s probe found of its Sandbox, with the mode of the Reply it ran for', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const sandbox = {available: false, reason: 'blocked-by-apparmor'} as const

  latest().say({type: 'SANDBOX_PROBED', sandbox})
  latest().say({type: 'SANDBOX_PROBED', sandbox, replyMode: 'auto'})

  expect(sandboxes).toEqual([
    {provider: 'claude', probed: {sandbox}},
    {provider: 'claude', probed: {sandbox, replyMode: 'auto'}},
  ])
  expect(events).toEqual([])
})

it('passes on the usage a host reports', () => {
  const hosts = setUp()
  hosts.connect('chatgpt')

  const report = {
    windows: [
      {
        id: 'primary',
        minutes: 300,
        model: null,
        usedPercent: 20,
        resetsAt: null,
      },
    ],
    partial: true,
    onCredits: false,
    readable: true,
  }

  latest().say({type: 'USAGE', report})

  expect(usageReports).toEqual([{provider: 'chatgpt', report}])
  expect(events).toEqual([])
})

it('passes on Reply events and drops messages that do not parse', () => {
  const hosts = setUp()
  hosts.connect('claude')

  latest().say(textDelta)
  latest().say({...textDelta, extra: true})
  latest().say({type: 'NOPE'})

  expect(events).toEqual([textDelta])
})

it('passes on where the Provider saved a Reply', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const {treeId, replyId} = textDelta

  const message = {
    type: 'REPLY_RECORDED',
    treeId,
    replyId,
    model: 'claude-haiku-5-5',
    session: {sessionId: 's1', messageId: 'm1'},
  } as const

  latest().say(message)

  expect(recorded).toEqual([message])
  expect(events).toEqual([])
})

it('passes on where the Provider session holds a Reply’s Prompt', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const {treeId, replyId} = textDelta

  const message = {
    type: 'PROMPT_RECORDED',
    treeId,
    replyId,
    session: {sessionId: 's1', messageId: 'p1'},
  } as const

  latest().say(message)

  expect(promptsRecorded).toEqual([message])
  expect(events).toEqual([])
})

it('passes on that a Retry’s cut dropped a Reply’s recorded Prompt', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const {treeId, replyId} = textDelta
  const message = {type: 'PROMPT_DROPPED', treeId, replyId} as const

  latest().say(message)

  expect(promptsDropped).toEqual([message])
  expect(events).toEqual([])
})

it('passes on that a Provider cut deleted Turns from its session', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const {treeId, replyId} = textDelta

  const message = {
    type: 'SESSION_CUT',
    treeId,
    replyId,
    dropFrom: 'p2',
  } as const

  latest().say(message)

  expect(sessionsCut).toEqual([message])
  expect(events).toEqual([])
})

it('answers a host’s session store requests, failures included', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const key = {projectKey: 'p', sessionId: 's'}
  const append = {op: 'append', key, entries: [{type: 'user'}]} as const

  latest().say({type: 'SESSION_STORE', requestId: 'r1', request: append})
  latest().say({
    type: 'SESSION_STORE',
    requestId: 'r2',
    request: {op: 'load', key},
  })

  expect(storeRequests).toEqual([append, {op: 'load', key}])
  expect(latest().received).toEqual([
    {
      type: 'session-store.result',
      requestId: 'r1',
      outcome: {ok: true, value: null},
    },
    {
      type: 'session-store.result',
      requestId: 'r2',
      outcome: {ok: false, message: 'The disk is full.'},
    },
  ])
})

it('is ready for a given Provider only when that Provider’s host is', () => {
  const hosts = setUp()
  hosts.connect('claude')
  latest().say(hostReady)

  expect(hosts.ready('claude')).toBe(true)
  expect(hosts.ready('chatgpt')).toBe(false)
})

it('sends commands to the Provider’s host', () => {
  const hosts = setUp()
  hosts.connect('claude')

  const command: HostCommand = {
    type: 'reply.start',
    request: {
      treeId: textDelta.treeId,
      replyId: textDelta.replyId,
      model: 'fake',
      systemPrompt: '',
      prompt: {text: 'Hi', attachments: [], messageId: crypto.randomUUID()},
      vendorProgram: {program: null, configDir: '/claude'},
      workingCopy: '/tree',
      session: null,
      thread: [],
      subagentIds: [],
      compactionSettings: {auto: true, threshold: null},
      systemPromptChanged: false,
      tools: DEFAULT_TREE_TOOLS,
      mcpServers: [],
      skills: [],
      skillRoots: [],
      permissionMode: 'full-access',
      hiddenFolders: [],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
      attachmentFolders: {
        own: '/tree-attachments/own',
        all: '/tree-attachments',
      },
      grants: [],
    },
  }

  hosts.send('claude', command)

  expect(latest().received).toEqual([command])
})

it('reports a crash and restarts after 1 s, 5 s, then 30 s, then stays down', () => {
  const hosts = setUp()
  hosts.connect('claude')

  for (const delay of RESTART_DELAYS_MS) {
    latest().say(hostReady)
    latest().crash()
    expect(hosts.ready('claude')).toBe(false)

    const before = spawned.length
    vi.advanceTimersByTime(delay - 1)
    expect(spawned).toHaveLength(before)
    vi.advanceTimersByTime(1)
    expect(spawned).toHaveLength(before + 1)
  }

  latest().crash()
  vi.advanceTimersByTime(60 * 60_000)

  expect(spawned).toHaveLength(1 + RESTART_DELAYS_MS.length)
  expect(crashes).toHaveLength(1 + RESTART_DELAYS_MS.length)
})

it('tells main which host crashed and how it exited', () => {
  const hosts = setUp()
  hosts.connect('chatgpt')

  latest().crash(134)

  expect(crashes).toEqual([{provider: 'chatgpt', code: 134}])
})

it('starts the backoff over once a restarted host has stayed up', () => {
  const hosts = setUp()
  hosts.connect('claude')

  latest().crash()
  vi.advanceTimersByTime(RESTART_DELAYS_MS[0] ?? 0)
  latest().say(hostReady)
  vi.advanceTimersByTime(STABLE_AFTER_MS)

  latest().crash()
  const before = spawned.length
  vi.advanceTimersByTime(RESTART_DELAYS_MS[0] ?? 0)

  expect(spawned).toHaveLength(before + 1)
})

it('ignores a message from a host it has replaced', () => {
  const hosts = setUp()
  hosts.connect('claude')
  const crashed = latest()

  crashed.crash()
  vi.advanceTimersByTime(RESTART_DELAYS_MS[0] ?? 0)
  crashed.say(textDelta)

  expect(events).toEqual([])
})

it('stops every host without counting it as a crash', () => {
  const hosts = setUp()
  hosts.connect('claude')

  hosts.stopAll()
  vi.advanceTimersByTime(60 * 60_000)

  expect(latest().isKilled()).toBe(true)
  expect(crashes).toEqual([])
  expect(spawned).toHaveLength(1)
})

it('reports where the host stands as it starts, crashes and gives up', () => {
  const hosts = setUp()
  hosts.connect('claude')
  latest().say(hostReady)

  for (const delay of RESTART_DELAYS_MS) {
    latest().crash()
    vi.advanceTimersByTime(delay)
  }

  latest().crash()

  expect(statuses).toEqual([
    'starting',
    'ready',
    ...RESTART_DELAYS_MS.flatMap(() => ['restarting', 'starting'] as const),
    'failed',
  ])
})

it('passes on each step of connecting', () => {
  const hosts = setUp()
  hosts.connect('claude')

  const step = {type: 'SIGN_IN_STEP', step: 'check-plan'} as const
  latest().say(step)
  latest().say({type: 'SIGN_IN_FINISHED', outcome: 'canceled'})

  expect(signInUpdates).toEqual([
    step,
    {type: 'SIGN_IN_FINISHED', outcome: 'canceled'},
  ])
  expect(events).toEqual([])
})

it('stops one host without counting it as a crash, and can start it again', () => {
  const hosts = setUp()
  hosts.connect('claude')
  hosts.connect('chatgpt')
  const [claude] = spawned

  hosts.stop('claude')
  vi.advanceTimersByTime(60 * 60_000)

  expect(claude?.isKilled()).toBe(true)
  expect(crashes).toEqual([])
  expect(() => hosts.send('claude', {type: 'sign-in.cancel'})).toThrow(
    'not running'
  )

  hosts.connect('claude')

  expect(spawned).toHaveLength(3)
})

it('does not restart a host that was stopped while its crash was handled', () => {
  let hosts: ReturnType<typeof createProviderHosts> | null = null

  hosts = createProviderHosts({
    loginPath: Promise.withResolvers<string | null>().promise,
    spawn: () => {
      const child = fakeProcess()
      spawned.push(child)

      return child.process
    },
    onReplyEvent: () => undefined,
    onPromptRecorded: () => undefined,
    onPromptDropped: () => undefined,
    onSessionCut: () => undefined,
    onReplyRecorded: () => undefined,
    onSignInUpdate: () => undefined,
    onModels: () => undefined,
    onSandbox: () => undefined,
    onUsage: () => undefined,
    onSessionStore: () => null,
    onCapabilities: () => undefined,
    onStatus: (_provider, status) => statuses.push(status),
    onMcpServerStatus: () => undefined,
    onCrash: provider => hosts?.stop(provider),
  })
  hosts.connect('claude')

  latest().crash()
  vi.advanceTimersByTime(60 * 60_000)

  expect(spawned).toHaveLength(1)
  expect(statuses).toEqual(['starting'])
})

function readyHost() {
  const hosts = setUp()
  hosts.connect('claude')
  latest().say(hostReady)

  return hosts
}

function asked() {
  const command = latest().received.at(-1)

  if (command?.type !== 'one-shot.run') throw new Error('No one-shot was run')

  return command
}

function finish(requestId: string, outcome: OneShotFinished['outcome']) {
  latest().say({type: 'ONE_SHOT_FINISHED', requestId, outcome})
}

const mcpRequest = {
  server: {
    id: 'linear',
    transport: {type: 'http', url: 'https://mcp.linear.app', headers: {}},
  },
  vendorProgram,
} as const

function signInsAsked() {
  return latest().received.flatMap(command =>
    command.type === 'mcp.sign-in' ? [command] : []
  )
}

describe('a one-shot', () => {
  it('runs on the host’s smallest Model and answers with the matching result', async () => {
    const hosts = readyHost()

    const first = hosts.runOneShot('claude', {prompt: 'Title?', vendorProgram})
    const firstId = asked().requestId
    const second = hosts.runOneShot('claude', {prompt: 'Again?', vendorProgram})
    const secondId = asked().requestId

    expect(latest().received).toEqual([
      {
        type: 'one-shot.run',
        requestId: firstId,
        request: {model: 'fake-small', prompt: 'Title?', vendorProgram},
      },
      {
        type: 'one-shot.run',
        requestId: secondId,
        request: {model: 'fake-small', prompt: 'Again?', vendorProgram},
      },
    ])
    expect(secondId).not.toBe(firstId)

    finish(secondId, {ok: false, message: 'Rate limited.'})
    finish(firstId, {ok: true, text: 'Trip to Lisbon'})

    await expect(first).resolves.toBe('Trip to Lisbon')
    await expect(second).rejects.toThrow('Rate limited.')
  })

  it('is refused when its host has no smallest Model', async () => {
    const hosts = setUp()
    hosts.connect('claude')
    latest().say({...hostReady, smallestModel: null})

    const refused = hosts.runOneShot('claude', {
      prompt: 'Title?',
      vendorProgram,
    })

    expect(spawned.flatMap(child => child.received)).toEqual([])
    await expect(refused).rejects.toThrow('can’t run a one-shot')
  })

  it('fails when its host is stopped first', async () => {
    const hosts = readyHost()

    const pending = hosts.runOneShot('claude', {
      prompt: 'Title?',
      vendorProgram,
    })

    const {requestId} = asked()
    const signIn = hosts.mcpSignIn('claude', mcpRequest, () => undefined)
    const [{requestId: signInId} = {requestId: ''}] = signInsAsked()

    const settled = Promise.all(
      [pending, signIn].map(async waiting =>
        waiting.then(() => 'resolved').catch(() => 'rejected')
      )
    )

    vi.advanceTimersByTime(ONE_SHOT_TIMEOUT_MS - 1)
    hosts.stop('claude')
    finish(requestId, {ok: true, text: 'Too late'})
    latest().say({
      type: 'MCP_SIGN_IN_FINISHED',
      requestId: signInId,
      outcome: {ok: true},
    })
    vi.useRealTimers()

    await expect(
      Promise.race([
        settled,
        new Promise(resolve => {
          setTimeout(() => resolve('pending'), 0)
        }),
      ])
    ).resolves.toEqual(['rejected', 'rejected'])
  })

  it('tells its host to cancel it once it takes too long', async () => {
    const hosts = readyHost()

    const pending = hosts.runOneShot('claude', {
      prompt: 'Title?',
      vendorProgram,
    })

    const {requestId} = asked()
    vi.advanceTimersByTime(ONE_SHOT_TIMEOUT_MS)

    await expect(pending).rejects.toThrow('took too long')
    expect(latest().received.at(-1)).toEqual({
      type: 'one-shot.cancel',
      requestId,
    })
  })

  it('runs on the Model asked for, in a fork, passing its answer on as it’s written', async () => {
    const hosts = readyHost()
    const fork = {sessionId: 's-1', messageId: 'm-4', subagentIds: []}
    const written: string[] = []

    const pending = hosts.runOneShot(
      'claude',
      {prompt: 'Summary?', vendorProgram, model: 'claude-opus-5', fork},
      {signal: new AbortController().signal, onText: d => written.push(d)}
    )

    const {requestId, request} = asked()
    latest().say({type: 'ONE_SHOT_TEXT', requestId, delta: 'Trip '})
    latest().say({type: 'ONE_SHOT_TEXT', requestId: 'other', delta: 'No'})
    latest().say({type: 'ONE_SHOT_TEXT', requestId, delta: 'plans'})
    finish(requestId, {ok: true, text: 'Trip plans'})

    expect(request).toEqual({
      prompt: 'Summary?',
      vendorProgram,
      model: 'claude-opus-5',
      fork,
      stream: true,
    })
    expect(written).toEqual(['Trip ', 'plans'])
    await expect(pending).resolves.toBe('Trip plans')
  })

  it('that can be stopped never takes too long, and once stopped tells its host to cancel it', async () => {
    const hosts = readyHost()
    const stop = new AbortController()

    const pending = hosts.runOneShot(
      'claude',
      {prompt: 'Summary?', vendorProgram},
      {signal: stop.signal}
    )

    const {requestId} = asked()
    vi.advanceTimersByTime(ONE_SHOT_TIMEOUT_MS * 10)
    vi.useRealTimers()

    await expect(
      Promise.race([
        pending,
        new Promise(resolve => {
          setTimeout(() => resolve('pending'), 0)
        }),
      ])
    ).resolves.toBe('pending')

    stop.abort()
    finish(requestId, {ok: true, text: 'Too late'})

    await expect(pending).rejects.toThrow('stopped')
    expect(latest().received.at(-1)).toEqual({
      type: 'one-shot.cancel',
      requestId,
    })
  })
})

it('passes on each MCP server’s status with the Provider whose host reported it', () => {
  const hosts = setUp()
  hosts.connect('chatgpt')
  latest().say({
    type: 'MCP_SERVER_STATUS',
    serverId: 'github',
    status: 'failed',
    message: 'npx not found',
  })

  expect(mcpStatuses).toEqual([
    {
      type: 'MCP_SERVER_STATUS',
      provider: 'chatgpt',
      serverId: 'github',
      status: 'failed',
      message: 'npx not found',
    },
  ])
})

describe('an MCP sign-in', () => {
  it('opens each page its host sends, and settles with the matching result', async () => {
    const hosts = readyHost()
    const pages: string[][] = [[], []]

    const first = hosts.mcpSignIn('claude', mcpRequest, url =>
      pages[0]?.push(url)
    )

    const second = hosts.mcpSignIn('claude', mcpRequest, url =>
      pages[1]?.push(url)
    )

    const [firstId, secondId] = signInsAsked().map(command => command.requestId)

    expect(signInsAsked()).toEqual([
      {type: 'mcp.sign-in', requestId: firstId, request: mcpRequest},
      {type: 'mcp.sign-in', requestId: secondId, request: mcpRequest},
    ])
    expect(secondId).not.toBe(firstId)

    latest().say({
      type: 'MCP_SIGN_IN_PAGE',
      requestId: secondId,
      url: 'https://b.test/',
    })
    latest().say({
      type: 'MCP_SIGN_IN_PAGE',
      requestId: firstId,
      url: 'https://a.test/',
    })
    latest().say({
      type: 'MCP_SIGN_IN_FINISHED',
      requestId: secondId,
      outcome: {ok: false, message: 'The sign-in was refused.'},
    })
    latest().say({
      type: 'MCP_SIGN_IN_FINISHED',
      requestId: firstId,
      outcome: {ok: true},
    })

    expect(pages).toEqual([['https://a.test/'], ['https://b.test/']])
    await expect(first).resolves.toBeUndefined()
    await expect(second).rejects.toThrow('The sign-in was refused.')
  })

  it('asks its host to cancel each of that server’s sign-ins, and no other', () => {
    const hosts = readyHost()
    const other = {...mcpRequest, server: {...mcpRequest.server, id: 'notes'}}

    void hosts.mcpSignIn('claude', mcpRequest, () => undefined)
    void hosts.mcpSignIn('claude', other, () => undefined)
    const [linear] = signInsAsked()

    hosts.cancelMcpSignIn('claude', 'linear')

    expect(
      latest().received.filter(command => command.type === 'mcp.sign-in-cancel')
    ).toEqual([{type: 'mcp.sign-in-cancel', requestId: linear?.requestId}])
  })

  it('is refused in plain words when its Provider isn’t connected', async () => {
    const hosts = setUp()
    hosts.connect('claude')

    await expect(
      hosts.mcpSignIn('claude', mcpRequest, () => undefined)
    ).rejects.toThrow('Connect Claude to sign in to this server.')
    expect(signInsAsked()).toEqual([])
  })

  it('fails when its host crashes first', async () => {
    const hosts = readyHost()
    const pending = hosts.mcpSignIn('claude', mcpRequest, () => undefined)
    const [{requestId} = {requestId: ''}] = signInsAsked()

    const oneShot = hosts.runOneShot('claude', {
      prompt: 'Title?',
      vendorProgram,
    })

    const {requestId: oneShotId} = asked()

    const settled = Promise.all(
      [pending, oneShot].map(async waiting =>
        waiting.then(() => 'resolved').catch(() => 'rejected')
      )
    )

    latest().crash()
    latest().say({type: 'MCP_SIGN_IN_FINISHED', requestId, outcome: {ok: true}})
    finish(oneShotId, {ok: true, text: 'Too late'})
    vi.useRealTimers()

    await expect(
      Promise.race([
        settled,
        new Promise(resolve => {
          setTimeout(() => resolve('pending'), 0)
        }),
      ])
    ).resolves.toEqual(['rejected', 'rejected'])
  })
})

describe('signing out', () => {
  it('asks the host to sign out and settles with its answer', async () => {
    const hosts = readyHost()

    const first = hosts.signOut('claude', vendorProgram)

    expect(latest().received).toEqual([{type: 'sign-out', vendorProgram}])

    latest().say({type: 'SIGN_OUT_FINISHED', outcome: {ok: true}})
    await expect(first).resolves.toBeUndefined()

    const second = hosts.signOut('claude', vendorProgram)
    latest().say({
      type: 'SIGN_OUT_FINISHED',
      outcome: {ok: false, message: 'Logout failed.'},
    })

    await expect(second).rejects.toThrow('Logout failed.')
  })

  it('is refused while its host isn’t ready', async () => {
    const hosts = setUp()
    hosts.connect('claude')

    await expect(hosts.signOut('claude', vendorProgram)).rejects.toThrow(
      'Claude isn’t running'
    )
    expect(latest().received).toEqual([])
  })

  it('fails when its host stops or takes too long', async () => {
    const hosts = readyHost()

    const stopped = hosts.signOut('claude', vendorProgram)
    hosts.stop('claude')

    await expect(stopped).rejects.toThrow('stopped')

    hosts.connect('claude')
    latest().say(hostReady)
    const slow = hosts.signOut('claude', vendorProgram)
    vi.advanceTimersByTime(SIGN_OUT_TIMEOUT_MS)

    await expect(slow).rejects.toThrow('took too long')
  })
})

function usageReadsAsked() {
  return latest().received.flatMap(command =>
    command.type === 'usage.read' ? [command] : []
  )
}

describe('reading usage when asked', () => {
  it('asks the host once for every Refresh made while it reads, settling them with its answer to that read', async () => {
    const hosts = readyHost()

    const first = hosts.readUsage('claude', vendorProgram)
    const second = hosts.readUsage('claude', vendorProgram)
    const [read] = usageReadsAsked()

    expect(usageReadsAsked()).toEqual([
      {
        type: 'usage.read',
        requestId: expect.any(String),
        vendorProgram,
        asked: true,
      },
    ])

    latest().say({
      type: 'USAGE_READ_FINISHED',
      requestId: 'an-unasked-read',
      outcome: {ok: false, message: 'Not that one.'},
    })
    latest().say({
      type: 'USAGE_READ_FINISHED',
      requestId: read?.requestId,
      outcome: {ok: true},
    })

    await expect(Promise.all([first, second])).resolves.toEqual([
      undefined,
      undefined,
    ])

    const failing = hosts.readUsage('claude', vendorProgram)
    const [, again] = usageReadsAsked()
    latest().say({
      type: 'USAGE_READ_FINISHED',
      requestId: again?.requestId,
      outcome: {ok: false, message: 'Rate limited.'},
    })

    await expect(failing).rejects.toThrow('Rate limited.')
  })

  it('is refused while its host isn’t ready', async () => {
    const hosts = setUp()
    hosts.connect('claude')

    await expect(hosts.readUsage('claude', vendorProgram)).rejects.toThrow(
      'Claude isn’t running, so its usage can’t be read now.'
    )
    expect(latest().received).toEqual([])
  })

  it('fails when its host stops, crashes or takes too long', async () => {
    const hosts = readyHost()

    const stopped = hosts.readUsage('claude', vendorProgram)
    hosts.stop('claude')

    await expect(stopped).rejects.toThrow('The claude host was stopped.')

    hosts.connect('claude')
    latest().say(hostReady)
    const crashed = hosts.readUsage('claude', vendorProgram)
    latest().crash()

    await expect(crashed).rejects.toThrow(
      'The claude host stopped unexpectedly.'
    )

    vi.advanceTimersByTime(RESTART_DELAYS_MS[0] ?? 0)
    latest().say(hostReady)
    const slow = hosts.readUsage('claude', vendorProgram)
    vi.advanceTimersByTime(USAGE_READ_TIMEOUT_MS)

    await expect(slow).rejects.toThrow('Claude took too long to answer.')
  })
})
