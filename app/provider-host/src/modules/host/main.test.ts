import type {HostPort} from './main'
import type {
  HostMcpServerStatus,
  HostMessage,
  McpCheckRequest,
  ProviderDriver,
  SandboxProbed,
  StartReplyEvent,
} from '@uz/contract/host'
import type {Model, UsageReport} from '@uz/contract/providers'
import type {ProgramTarget} from '@uz/vendor-program'

import {createFakeDriver} from '#modules/fake-driver/main'
import {PROVIDER_CAPABILITIES} from '@uz/contract/provider-capabilities'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {expect, it} from 'vitest'

import {runHost} from './main'

const request = {
  treeId: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
  replyId: '01a16096-00ae-7d3b-8205-6b76ddc26ce0',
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
  permissionMode: 'full-access',
  hiddenFolders: [],
  treesFolder: '/trees',
  workingCopiesFolder: '/working-copies',
  attachmentFolders: {own: '/tree-attachments/own', all: '/tree-attachments'},
  mcpServers: [],
  skills: [],
  skillRoots: [],
  grants: [],
}

function fakeMain() {
  const sent: HostMessage[] = []
  const listeners: ((event: {data: unknown}) => void)[] = []

  const port: HostPort = {
    postMessage: message => sent.push(message),
    on: (_event, listener) => listeners.push(listener),
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the port carries unparsed data, as from main
  function command(data: unknown) {
    for (const listener of listeners) listener({data})
  }

  return {port, sent, command}
}

async function unhandledDuring(run: () => Promise<void>) {
  const unhandled: unknown[] = []

  function note(cause: unknown) {
    unhandled.push(cause)
  }

  process.on('unhandledRejection', note)

  try {
    await run()
    // Node reports a rejection as unhandled only once the microtasks drain.
    await new Promise(resolve => {
      setTimeout(resolve, 0)
    })
  } finally {
    process.off('unhandledRejection', note)
  }

  return unhandled
}

async function finished(sent: HostMessage[]) {
  await expect.poll(() => sent.at(-1)?.type).toBe('RUN_FINISHED')
}

it('says it is ready with the driver’s smallest Model and capabilities', async () => {
  const main = fakeMain()

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    capabilities: PROVIDER_CAPABILITIES.chatgpt,
  }))

  expect(main.sent).toEqual([
    {
      type: 'HOST_READY',
      smallestModel: 'fake-small',
      capabilities: {
        pdfAttachments: false,
        mcpOAuth: true,
        sseMcp: false,
        sessionFromTranscript: false,
      },
    },
  ])
})

it('says it is ready with no smallest Model when the driver can’t read one', async () => {
  const main = fakeMain()

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    smallestModel: async () => {
      throw new Error('not signed in')
    },
  }))

  expect(main.sent).toMatchObject([{type: 'HOST_READY', smallestModel: null}])
})

async function pending(promise: Promise<unknown>) {
  const waited = Symbol('waited')

  const first = await Promise.race([
    promise,
    new Promise(resolve => {
      setTimeout(() => resolve(waited), 0)
    }),
  ])

  return first === waited
}

it('hands the driver the login shell’s PATH once main sends it, and none when main read none', async () => {
  const sentPaths: (string | null)[] = ['/home/sam/.local/bin:/usr/bin', null]
  const handed: (string | undefined)[] = []

  for (const sentPath of sentPaths) {
    const main = fakeMain()
    let loginPath: Promise<string | undefined> = Promise.resolve('unset')

    await runHost(main.port, 'claude', (_store, path) => {
      loginPath = path

      return createFakeDriver({delayMs: 0})
    })

    expect(await pending(loginPath)).toBe(true)

    main.command({type: 'login-shell.path', path: sentPath})
    handed.push(await loginPath)
  }

  expect(handed).toEqual(['/home/sam/.local/bin:/usr/bin', undefined])
})

const vendorProgram = {program: null, configDir: '/codex'}

const pro = {
  id: 'pro',
  name: 'Pro',
  isDefault: false,
  resolvesTo: null,
  needsAppUpdate: false,
}

function listing(outcomes: (() => Promise<Model[]>)[]) {
  const asked: unknown[] = []

  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    async listModels(input) {
      asked.push(input)
      const outcome = outcomes.shift()

      if (!outcome) throw new Error('No list was expected')

      return outcome()
    },
  }

  return {driver, asked}
}

it('lists the driver’s Models for main', async () => {
  const main = fakeMain()
  const {driver, asked} = listing([async () => [pro]])
  await runHost(main.port, 'claude', () => driver)

  main.command({type: 'models.list', vendorProgram})
  await expect.poll(() => main.sent.at(-1)?.type).toBe('MODELS_CHANGED')

  expect(asked).toEqual([vendorProgram])
  expect(main.sent.at(-1)).toEqual({type: 'MODELS_CHANGED', models: [pro]})
})

it('tells main nothing when the driver fails to list its Models', async () => {
  const main = fakeMain()

  const {driver} = listing([
    async () => {
      throw new Error('codex would not start')
    },
    async () => [pro],
  ])

  await runHost(main.port, 'claude', () => driver)

  const unhandled = await unhandledDuring(async () => {
    main.command({type: 'models.list', vendorProgram})
    main.command({type: 'models.list', vendorProgram})
    await expect.poll(() => main.sent.at(-1)?.type).toBe('MODELS_CHANGED')
  })

  expect(unhandled).toEqual([])

  expect(
    main.sent.filter(message => message.type === 'MODELS_CHANGED')
  ).toEqual([{type: 'MODELS_CHANGED', models: [pro]}])
})

it('tells main each list the driver learns on its own', async () => {
  const main = fakeMain()
  const listeners: ((models: Model[]) => void)[] = []

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    onModelsChanged: listener => listeners.push(listener),
  }))

  const [learned] = listeners
  learned?.([pro])
  learned?.([])

  expect(main.sent.slice(1)).toEqual([
    {type: 'MODELS_CHANGED', models: [pro]},
    {type: 'MODELS_CHANGED', models: []},
  ])
})

it('tells main what each probe of the Sandbox finds, with the mode of the Reply it ran for', async () => {
  const main = fakeMain()
  const listeners: ((probed: SandboxProbed) => void)[] = []
  const off = {available: false, reason: 'blocked'} as const

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    onSandboxProbed: listener => listeners.push(listener),
  }))

  const [probed] = listeners
  probed?.({sandbox: off})
  probed?.({sandbox: off, replyMode: 'supervised'})

  expect(main.sent.slice(1)).toEqual([
    {type: 'SANDBOX_PROBED', sandbox: off},
    {type: 'SANDBOX_PROBED', sandbox: off, replyMode: 'supervised'},
  ])
})

const usageReport: UsageReport = {
  windows: [
    {
      id: 'five_hour',
      minutes: 300,
      model: null,
      usedPercent: 34,
      resetsAt: '2026-12-15T20:00:00.000Z',
    },
  ],
  partial: false,
  onCredits: false,
  readable: true,
}

it('reads usage as main asks, telling main each report and then that the read finished, or with the driver’s words when it failed', async () => {
  const main = fakeMain()
  const asked: unknown[] = []
  const listeners: ((report: UsageReport) => void)[] = []

  const outcomes = [
    async () => {
      for (const listener of listeners) listener(usageReport)
    },
    async () => {
      throw new Error('Claude didn’t answer')
    },
  ]

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    onUsage: listener => listeners.push(listener),
    async readUsage(...input) {
      asked.push(input)
      await outcomes.shift()?.()
    },
  }))

  main.command({
    type: 'usage.read',
    requestId: 'r1',
    vendorProgram,
    asked: true,
  })
  await expect.poll(() => main.sent.length).toBe(3)
  main.command({
    type: 'usage.read',
    requestId: 'r2',
    vendorProgram,
    asked: false,
  })
  await expect.poll(() => main.sent.length).toBe(4)

  expect(asked).toEqual([
    [vendorProgram, true],
    [vendorProgram, false],
  ])
  expect(main.sent.slice(1)).toEqual([
    {type: 'USAGE', report: usageReport},
    {type: 'USAGE_READ_FINISHED', requestId: 'r1', outcome: {ok: true}},
    {
      type: 'USAGE_READ_FINISHED',
      requestId: 'r2',
      outcome: {ok: false, message: 'Claude didn’t answer'},
    },
  ])
})

it('streams a Reply back to main, and stops it on main’s word', async () => {
  const main = fakeMain()
  await runHost(main.port, 'claude', () => createFakeDriver({delayMs: 1}))

  main.command({
    type: 'reply.start',
    request: {
      ...request,
      prompt: {
        text: 'Please /hang',
        attachments: [],
        messageId: crypto.randomUUID(),
      },
    },
  })
  await expect
    .poll(
      () => main.sent.filter(message => message.type === 'TEXT_DELTA').length
    )
    .toBeGreaterThan(3)

  main.command({type: 'reply.stop', replyId: request.replyId})
  await finished(main.sent)

  expect(main.sent[1]).toEqual({
    type: 'RUN_STARTED',
    treeId: request.treeId,
    replyId: request.replyId,
  })
  expect(main.sent.at(-1)).toMatchObject({status: 'stopped'})
})

it('fails the Reply when the driver throws', async () => {
  const main = fakeMain()

  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    // oxlint-disable-next-line require-yield -- a driver that breaks before its first event
    async *startReply() {
      throw new Error('vendor program missing')
    },
  }

  await runHost(main.port, 'claude', () => driver)

  main.command({type: 'reply.start', request})
  await finished(main.sent)

  expect(main.sent.at(-1)).toEqual({
    type: 'RUN_FINISHED',
    treeId: request.treeId,
    replyId: request.replyId,
    status: 'failed',
    failure: {code: 'driver-error', message: 'vendor program missing'},
  })
})

const signInRequest = {program: null, configDir: '/nowhere'}

async function lastStep(sent: HostMessage[], step: string) {
  await expect.poll(() => sent.at(-1)).toMatchObject({step})
}

async function signInFinished(sent: HostMessage[]) {
  await expect.poll(() => sent.at(-1)?.type).toBe('SIGN_IN_FINISHED')
}

it('streams each step of connecting back to main', async () => {
  const main = fakeMain()
  await runHost(main.port, 'claude', () =>
    createFakeDriver({delayMs: 0, signInAnswerMs: null})
  )

  main.command({type: 'sign-in.start', request: signInRequest})
  await lastStep(main.sent, 'sign-in-page')
  main.command({type: 'sign-in.page-opened'})
  await lastStep(main.sent, 'paste-code')
  main.command({type: 'sign-in.code', code: 'fake-code'})
  await signInFinished(main.sent)

  expect(main.sent.at(-1)).toMatchObject({outcome: 'connected'})
})

it('passes a cancel on to the driver', async () => {
  const main = fakeMain()
  await runHost(main.port, 'claude', () =>
    createFakeDriver({delayMs: 0, signInAnswerMs: null})
  )

  main.command({type: 'sign-in.start', request: signInRequest})
  await lastStep(main.sent, 'sign-in-page')
  main.command({type: 'sign-in.cancel'})
  await signInFinished(main.sent)

  expect(main.sent.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'canceled',
  })
})

it('fails connecting when the driver throws', async () => {
  const main = fakeMain()

  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    // oxlint-disable-next-line require-yield -- a driver that breaks before its first step
    async *signIn() {
      throw new Error('no vendor program')
    },
  }

  await runHost(main.port, 'claude', () => driver)

  main.command({type: 'sign-in.start', request: signInRequest})
  await signInFinished(main.sent)

  expect(main.sent.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'failed',
    failure: {reason: 'failed', message: 'no vendor program'},
  })
})

it('passes a driver’s session store requests to main and main’s answers back', async () => {
  const main = fakeMain()
  let loaded: Promise<unknown> = Promise.resolve()

  await runHost(main.port, 'claude', store => {
    loaded = store.load({projectKey: 'p', sessionId: 's'})

    return createFakeDriver({delayMs: 0})
  })

  const [asked] = main.sent

  if (asked?.type !== 'SESSION_STORE') throw new Error('Nothing was asked')

  main.command({
    type: 'session-store.result',
    requestId: asked.requestId,
    outcome: {ok: true, value: [{type: 'user', uuid: 'a'}]},
  })

  await expect(loaded).resolves.toEqual([{type: 'user', uuid: 'a'}])
})

const cut = {
  type: 'session.cut',
  treeId: request.treeId,
  replyId: request.replyId,
  session: {
    type: 'cut',
    sessionId: 's',
    messageId: 'kept',
    keepThrough: 'kept',
    dropFrom: 'deleted',
  },
  subagentIds: ['subagent'],
  vendorProgram: {program: null, configDir: '/codex'},
}

function cutting(outcomes: (() => Promise<boolean>)[]) {
  const asked: unknown[] = []

  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    async cutSession(input) {
      asked.push(input)
      const outcome = outcomes.shift()

      if (!outcome) throw new Error('No cut was expected')

      return outcome()
    },
  }

  return {driver, asked}
}

it('tells main once the driver has cut the session', async () => {
  const main = fakeMain()
  const {driver, asked} = cutting([async () => true])
  await runHost(main.port, 'claude', () => driver)

  main.command(cut)
  await expect.poll(() => main.sent.at(-1)?.type).toBe('SESSION_CUT')

  expect(asked).toEqual([
    {
      session: cut.session,
      subagentIds: cut.subagentIds,
      vendorProgram: cut.vendorProgram,
    },
  ])
  expect(main.sent.at(-1)).toEqual({
    type: 'SESSION_CUT',
    treeId: cut.treeId,
    replyId: cut.replyId,
    dropFrom: 'deleted',
  })
})

it('tells main nothing when the driver leaves the cut for later or fails it', async () => {
  const main = fakeMain()
  const failed = '01a16096-00b0-7d3b-8205-6b76ddc26ce0'
  const made = '01a16096-00b1-7d3b-8205-6b76ddc26ce0'

  const {driver} = cutting([
    async () => false,
    async () => {
      throw new Error('codex would not start')
    },
    async () => true,
  ])

  await runHost(main.port, 'claude', () => driver)

  const unhandled = await unhandledDuring(async () => {
    main.command(cut)
    main.command({...cut, replyId: failed})
    main.command({...cut, replyId: made})
    await expect.poll(() => main.sent.at(-1)?.type).toBe('SESSION_CUT')
  })

  expect(unhandled).toEqual([])

  expect(main.sent.filter(message => message.type === 'SESSION_CUT')).toEqual([
    {
      type: 'SESSION_CUT',
      treeId: cut.treeId,
      replyId: made,
      dropFrom: 'deleted',
    },
  ])
})

it('has the driver delete the sessions main names, leaving no unhandled rejection when a deletion fails', async () => {
  const main = fakeMain()
  const asked: unknown[] = []

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    async deleteSessions(input) {
      asked.push(input)

      throw new Error('codex would not start')
    },
  }))

  const deletion = {sessionIds: ['s', 't'], vendorProgram}

  const unhandled = await unhandledDuring(async () => {
    main.command({type: 'session.delete', ...deletion})
    await expect.poll(() => asked).toEqual([deletion])
  })

  expect(unhandled).toEqual([])
  expect(main.sent.slice(1)).toEqual([])
})

it('has the driver forget the sessions main names, leaving no unhandled rejection when it fails', async () => {
  const main = fakeMain()
  const asked: unknown[] = []

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    async forgetSessions(input) {
      asked.push(input)

      throw new Error('codex would not start')
    },
  }))

  const forgetting = {sessionIds: ['s', 't'], vendorProgram}

  const unhandled = await unhandledDuring(async () => {
    main.command({type: 'session.forget', ...forgetting})
    await expect.poll(() => asked).toEqual([forgetting])
  })

  expect(unhandled).toEqual([])
  expect(main.sent.slice(1)).toEqual([])
})

const oneShot = {
  type: 'one-shot.run',
  requestId: 'title-1',
  request: {
    model: 'haiku',
    prompt: 'Name this conversation.',
    vendorProgram: {program: null, configDir: '/claude'},
  },
}

function oneShots(outcomes: ((signal: AbortSignal) => Promise<string>)[]) {
  const asked: unknown[] = []
  const signals: AbortSignal[] = []

  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    async runOneShot(input, signal) {
      asked.push(input)
      signals.push(signal)
      const outcome = outcomes.shift()

      if (!outcome) throw new Error('No one-shot was expected')

      return outcome(signal)
    },
  }

  return {driver, asked, signals}
}

async function oneShotFinished(sent: HostMessage[]) {
  await expect.poll(() => sent.at(-1)?.type).toBe('ONE_SHOT_FINISHED')
}

it('runs a one-shot and answers main with its text', async () => {
  const main = fakeMain()
  const {driver, asked} = oneShots([async () => 'Otters at dusk'])
  await runHost(main.port, 'claude', () => driver)

  main.command(oneShot)
  await oneShotFinished(main.sent)

  expect(asked).toEqual([oneShot.request])
  expect(main.sent.at(-1)).toEqual({
    type: 'ONE_SHOT_FINISHED',
    requestId: 'title-1',
    outcome: {ok: true, text: 'Otters at dusk'},
  })
})

it('answers main with the message when a one-shot fails', async () => {
  const main = fakeMain()

  const {driver} = oneShots([
    async () => {
      throw new Error('You hit your limit.')
    },
  ])

  await runHost(main.port, 'claude', () => driver)

  main.command(oneShot)
  await oneShotFinished(main.sent)

  expect(main.sent.at(-1)).toEqual({
    type: 'ONE_SHOT_FINISHED',
    requestId: 'title-1',
    outcome: {ok: false, message: 'You hit your limit.'},
  })
})

it('sends main a One-shot’s text as it’s written only when main asks for a stream', async () => {
  const main = fakeMain()

  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    async runOneShot(_input, _signal, onText) {
      onText?.('Otters')

      return 'Otters'
    },
  }

  await runHost(main.port, 'claude', () => driver)

  main.command(oneShot)
  await oneShotFinished(main.sent)
  main.command({
    ...oneShot,
    requestId: 'summary-1',
    request: {...oneShot.request, stream: true},
  })
  await expect
    .poll(() => main.sent.filter(m => m.type === 'ONE_SHOT_FINISHED').length)
    .toBe(2)

  expect(main.sent.filter(m => m.type === 'ONE_SHOT_TEXT')).toEqual([
    {type: 'ONE_SHOT_TEXT', requestId: 'summary-1', delta: 'Otters'},
  ])
})

async function untilAborted(signal: AbortSignal): Promise<string> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Canceled.')))
  })
}

it('cancels only the one-shot main names', async () => {
  const main = fakeMain()
  const {driver, signals} = oneShots([untilAborted, untilAborted])
  await runHost(main.port, 'claude', () => driver)

  main.command(oneShot)
  main.command({...oneShot, requestId: 'title-2'})
  main.command({type: 'one-shot.cancel', requestId: 'title-2'})
  await oneShotFinished(main.sent)

  expect(main.sent.at(-1)).toEqual({
    type: 'ONE_SHOT_FINISHED',
    requestId: 'title-2',
    outcome: {ok: false, message: 'Canceled.'},
  })
  expect(signals.map(signal => signal.aborted)).toEqual([false, true])
})

const mcpSignInRequest = {
  server: {
    id: 'notes',
    transport: {
      type: 'http' as const,
      url: 'https://notes.example',
      headers: {},
    },
  },
  vendorProgram,
}

it('signs in to an MCP server, telling main the page to open, then that it finished', async () => {
  const main = fakeMain()
  const asked: unknown[] = []

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    async mcpSignIn(asking, openPage) {
      asked.push(asking)
      openPage('https://notes.example/authorize')
    },
  }))

  main.command({type: 'mcp.sign-in', requestId: 'a', request: mcpSignInRequest})
  await expect.poll(() => main.sent.at(-1)?.type).toBe('MCP_SIGN_IN_FINISHED')

  expect(asked).toEqual([mcpSignInRequest])
  expect(main.sent.slice(1)).toEqual([
    {
      type: 'MCP_SIGN_IN_PAGE',
      requestId: 'a',
      url: 'https://notes.example/authorize',
    },
    {type: 'MCP_SIGN_IN_FINISHED', requestId: 'a', outcome: {ok: true}},
  ])
})

it('fails an MCP sign-in with the driver’s words, and stops one main cancels', async () => {
  const main = fakeMain()

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    async mcpSignIn(asking, _openPage, signal) {
      if (asking.server.id === 'notes') {
        throw new Error('The server refused the sign-in.')
      }

      await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('Sign-in canceled.'))
        })
      })
    },
  }))

  main.command({type: 'mcp.sign-in', requestId: 'a', request: mcpSignInRequest})
  await expect.poll(() => main.sent.at(-1)?.type).toBe('MCP_SIGN_IN_FINISHED')

  const other = {
    ...mcpSignInRequest,
    server: {...mcpSignInRequest.server, id: 'calendar'},
  }

  main.command({type: 'mcp.sign-in', requestId: 'b', request: other})
  main.command({type: 'mcp.sign-in-cancel', requestId: 'b'})
  await expect.poll(() => main.sent.length).toBe(3)

  expect(main.sent.slice(1)).toEqual([
    {
      type: 'MCP_SIGN_IN_FINISHED',
      requestId: 'a',
      outcome: {ok: false, message: 'The server refused the sign-in.'},
    },
    {
      type: 'MCP_SIGN_IN_FINISHED',
      requestId: 'b',
      outcome: {ok: false, message: 'Sign-in canceled.'},
    },
  ])
})

it('tells main each MCP server status the driver reports', async () => {
  const main = fakeMain()
  const listeners: ((status: HostMcpServerStatus) => void)[] = []

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    onMcpServerStatus: listener => listeners.push(listener),
  }))

  listeners[0]?.({
    type: 'MCP_SERVER_STATUS',
    serverId: 'notes',
    status: 'needs-sign-in',
  })

  expect(main.sent.slice(1)).toEqual([
    {type: 'MCP_SERVER_STATUS', serverId: 'notes', status: 'needs-sign-in'},
  ])
})

it('has the driver check the MCP servers main asks it to, leaving no unhandled rejection when the check fails', async () => {
  const main = fakeMain()
  const checked: McpCheckRequest[] = []

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    async checkMcpServers(asked) {
      checked.push(asked)

      throw new Error('claude stopped.')
    },
  }))

  const check = {servers: [mcpSignInRequest.server], vendorProgram}

  main.command({type: 'mcp.check', request: check})

  await expect.poll(() => checked).toEqual([check])
})

it('signs out through the driver and tells main once it has, or with the driver’s words when it couldn’t', async () => {
  const main = fakeMain()
  const asked: unknown[] = []

  const outcomes = [
    async () => undefined,
    async () => {
      throw new Error('Logout failed: offline')
    },
  ]

  await runHost(main.port, 'claude', () => ({
    ...createFakeDriver({delayMs: 0}),
    async signOut(input) {
      asked.push(input)
      await outcomes.shift()?.()
    },
  }))

  main.command({type: 'sign-out', vendorProgram})
  await expect.poll(() => main.sent.length).toBe(2)
  main.command({type: 'sign-out', vendorProgram})
  await expect.poll(() => main.sent.length).toBe(3)

  expect(asked).toEqual([vendorProgram, vendorProgram])
  expect(main.sent.slice(1)).toEqual([
    {type: 'SIGN_OUT_FINISHED', outcome: {ok: true}},
    {
      type: 'SIGN_OUT_FINISHED',
      outcome: {ok: false, message: 'Logout failed: offline'},
    },
  ])
})

const downloaded = {
  ...request,
  vendorProgram: {
    program: {
      path: '/vendor/claude/2.1.307/claude',
      build: {
        url: 'https://downloads.example/claude',
        sha256: 'a'.repeat(64),
        size: 1,
      },
    },
    configDir: '/claude',
  },
}

const crashed = {code: 'program-crashed', message: 'Claude stopped.'} as const

function failingAfter(events: StartReplyEvent[]): ProviderDriver {
  return {
    ...createFakeDriver({delayMs: 0}),
    async *startReply() {
      yield* events
      yield {
        type: 'RUN_FINISHED',
        treeId: request.treeId,
        replyId: request.replyId,
        status: 'failed',
        failure: crashed,
      }
    },
  }
}

async function failureOfReply(
  driver: ProviderDriver,
  intact: (program: ProgramTarget) => boolean
) {
  const main = fakeMain()
  const checked: unknown[] = []

  await runHost(
    main.port,
    'claude',
    () => driver,
    async program => {
      checked.push(program)

      return intact(program)
    }
  )

  main.command({type: 'reply.start', request: downloaded})
  await finished(main.sent)

  return {finished: main.sent.at(-1), checked}
}

const started = {
  type: 'RUN_STARTED',
  treeId: request.treeId,
  replyId: request.replyId,
} as const

it('says the Provider couldn’t start when its Reply failed before any content and its program isn’t intact', async () => {
  const {finished: reply, checked} = await failureOfReply(
    failingAfter([started]),
    () => false
  )

  expect(checked).toEqual([downloaded.vendorProgram.program])
  expect(reply).toMatchObject({
    status: 'failed',
    failure: {code: 'program-wont-start', message: 'Claude couldn’t start.'},
  })
})

it('says the Provider couldn’t start when its driver threw before any event and its program isn’t intact', async () => {
  const driver: ProviderDriver = {
    ...createFakeDriver({delayMs: 0}),
    // oxlint-disable-next-line require-yield -- a driver that breaks before its first event
    async *startReply() {
      throw new Error('spawn ENOENT')
    },
  }

  const {finished: reply} = await failureOfReply(driver, () => false)

  expect(reply).toMatchObject({
    failure: {code: 'program-wont-start', message: 'Claude couldn’t start.'},
  })
})

it('keeps the failure of a Reply that failed before any content when its program is intact', async () => {
  const {finished: reply} = await failureOfReply(
    failingAfter([started]),
    () => true
  )

  expect(reply).toMatchObject({failure: crashed})
})

it('keeps the failure of a Reply that failed after content arrived, whatever its program’s files', async () => {
  const {finished: reply} = await failureOfReply(
    failingAfter([started, {...started, type: 'TEXT_DELTA', delta: 'Hel'}]),
    () => false
  )

  expect(reply).toMatchObject({failure: crashed})
})
