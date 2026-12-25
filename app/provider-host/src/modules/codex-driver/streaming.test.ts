import type {CodexSetting, FakeCodexOptions} from './replay'
import type {HostAttachment} from '@uz/contract/attachments'
import type {
  HostMcpServerStatus,
  PromptRecorded,
  ReplyRecorded,
  ReplyRequest,
  ReplySession,
  SandboxProbed,
  SessionRef,
  SignInRequest,
  StartReplyEvent,
  Thread,
} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {ApprovalGrant, PermissionMode} from '@uz/contract/permissions'
import type {SandboxAvailability, UsageReport} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {TreeTools} from '@uz/contract/tools'
import type {ApprovalAnswer} from '@uz/contract/turns'

import {
  attachedFiles,
  byPathOnly,
  PNG_BASE64,
  SHRUNK_BASE64,
} from '#modules/test-attachments/main'
import {heldIdle} from '#modules/test-idle/main'
import {
  FAKE_MCP_SERVER_ID,
  fakeMcpServer,
  PEEK_WORD,
  POKE_WORD,
} from '#modules/test-mcp-server/main'
import {fakeStore} from '#modules/test-store/main'
import {explainingLabels} from '#modules/thread-replay/main'
import {isReplyEvent} from '@uz/contract/host'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {foldReplyEvent, foldSubagentSteps, NEW_REPLY} from '@uz/contract/turns'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'
import {z} from 'zod'

import {createCodexDriver, spawnCodex} from './main'
import {readRecording} from './recorded'
import {
  fakeCodexEnv,
  FakeCodexRunSchema,
  mcpStandIns,
  RECORDINGS,
  replayCodex,
  TREES_FOLDER_STAND_IN,
} from './replay'
import {folderOf} from './rollouts'

const STARTED = readRecording('started.ndjson')
const RESUMED = readRecording('resumed.ndjson')
const FORKED = readRecording('forked.ndjson')
const STOPPED = readRecording('stopped.ndjson')
const REWOUND = readRecording('reverted.ndjson')
const THANKED = readRecording('thanked.ndjson')
const RECONNECTED = readRecording('reconnected.ndjson')
const COMPACTED = readRecording('compacted.ndjson')
const COMPACTION_SETTINGS = readRecording('compaction-settings.ndjson')
const TOOLS = readRecording('tools.ndjson')
const APPROVALS = readRecording('approvals.ndjson')
const SANDBOX = readRecording('sandbox.ndjson')
const AUTO_REVIEW = readRecording('auto-review.ndjson')
const ACCEPTING = readRecording('auto-accept-edits.ndjson')
const UNANSWERED = readRecording('auto-review-unanswered.ndjson')
const USAGE_READ = readRecording('usage-read.ndjson')

const {id: THREAD_ID, rollout: ROLLOUT} = STARTED.thread('thread/start')
const FIRST_TURN = STARTED.turn(0).id
const SECOND_TURN = STARTED.turn(1).id
const RESUMED_TURN = RESUMED.turn(0).id

const {id: FORKED_THREAD_ID, rollout: FORKED_ROLLOUT} =
  FORKED.thread('thread/fork')

const FORKED_TURN = FORKED.turn(0).id
const MODEL = 'gpt-6.1-sol'

const DEFAULT_COMPACTION_SETTINGS: CompactionSettings = {
  auto: true,
  threshold: null,
}

const {id: STOPPED_THREAD_ID, rollout: STOPPED_ROLLOUT} =
  STOPPED.thread('thread/start')

const STOPPED_TURN = STOPPED.turn(0).id
const AFTER_STOP_TURN = STOPPED.turn(1).id

const {id: REWOUND_THREAD_ID, rollout: REWOUND_ROLLOUT} =
  REWOUND.thread('thread/start')

const HI_TURN = REWOUND.turn(0).id
const BYE_TURN = REWOUND.turn(1).id
const RETRIED_TURN = REWOUND.turn(2).id
const REVERTED_ROLLOUT = REWOUND.thread('thread/revert').rollout

const THANKED_THREAD_ID = THANKED.thread('thread/start').id
const HELLO_TURN = THANKED.turn(0).id
const GOODBYE_TURN = THANKED.turn(1).id
const THANKS_TURN = THANKED.turn(2).id

const RECONNECTED_THREAD_ID = RECONNECTED.thread('thread/start').id
const RECONNECTED_TURN = RECONNECTED.turn(0).id

const COMPACTED_THREAD_ID = COMPACTED.thread('thread/start').id

const LIMIT_LIFTS = new Date(
  STARTED.rateLimits().primary.resetsAt * 1000
).toISOString()

type Streamed = StartReplyEvent

const cleanUps: (() => Promise<void>)[] = []
const changedSettings: string[] = []

afterEach(async () => {
  vi.useRealTimers()

  let messages: string[] = []

  try {
    for (const cleanUp of cleanUps.splice(0).toReversed()) await cleanUp()
  } finally {
    messages = changedSettings.splice(0)
  }

  if (messages.length > 0) throw new Error(messages.join('\n\n'))
})

function folder(prefix: string) {
  const made = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  cleanUps.push(async () => fs.rmSync(made, {recursive: true, force: true}))

  return made
}

const DEFAULT_TOOLS_OFF = {
  'skills.bundled.enabled': false,
  'features.plugins': false,
  'features.apps': false,
}

function idOf(lines: string[], method: string, nth = 0) {
  const asked = lines
    .filter(line => line.includes(`"kind":"in"`))
    .filter(line => line.includes(`"method":"${method}"`))[nth]

  const id = asked?.match(/"id":(\d+),/)?.[1]

  if (id === undefined) throw new Error(`The recording sends no ${method}`)

  return Number(id)
}

function answerTo(lines: string[], method: string, nth = 0) {
  const id = idOf(lines, method, nth)

  return lines.findIndex(line =>
    line.startsWith(`{"kind":"out","message":{"id":${id},"result"`)
  )
}

function edited(name: string, edit: (text: string) => string) {
  const text = fs.readFileSync(
    path.join(import.meta.dirname, 'recordings', name),
    'utf8'
  )

  const file = path.join(folder('uz-recording-'), name)
  fs.writeFileSync(file, edit(text))

  return file
}

function extendSavedRollout(
  store: ReturnType<typeof fakeStore>,
  configDir: string,
  ...turnIds: string[]
) {
  const {projectKey, sessionId} = folderOf(THREAD_ID)
  const saved = store.filesOf(projectKey, sessionId).get(ROLLOUT)

  if (!saved) throw new Error('The app has no copy of the rollout')

  const file = path.join(configDir, ...ROLLOUT.split('/'))
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(
    file,
    Buffer.concat([
      Buffer.from(saved.base64, 'base64'),
      ...turnIds.map(id =>
        Buffer.from(`${JSON.stringify({type: 'turn', id})}\n`)
      ),
    ])
  )

  return file
}

const SYSTEM_PROMPT = 'You answer in as few words as you can.'

function skipping(reason: string, ...fields: CodexSetting[]) {
  return fields.map(field => ({field, reason}))
}

const RECORDED_UNDER_FULL_ACCESS = skipping(
  'The recording ran under full access: the test checks what the driver sends under Supervised, not what Codex answers.',
  'config',
  'sandbox',
  'approvalPolicy',
  'sandboxPolicy'
)

async function setUp(
  recordings: string[],
  {
    store = fakeStore(),
    platform = 'darwin',
    sandbox = {available: true},
    loginPath,
    workingCopy = folder('uz-codex-tree-'),
    ...behavior
  }: {
    store?: ReturnType<typeof fakeStore>
    platform?: NodeJS.Platform
    sandbox?: SandboxAvailability
    loginPath?: Promise<string | undefined>
    workingCopy?: string
  } & FakeCodexOptions = {}
) {
  const fake = await replayCodex()
  cleanUps.push(fake.cleanUp)
  const configDir = folder('uz-codex-home-')
  const reports = folder('uz-codex-reports-')
  const idle = heldIdle()
  const exits: Promise<unknown>[] = []
  const environments: NodeJS.ProcessEnv[] = []
  const developerTools = {present: true}

  const driver = createCodexDriver({
    store: store.client,
    hasDeveloperTools: async () => developerTools.present,
    loginPath,
    platform,
    probe: async () => sandbox,
    spawn: (command, options) => {
      environments.push(options.env)
      const child = spawnCodex(command, options)
      exits.push(once(child, 'exit').catch(() => undefined))

      return child
    },
    commandFor: program => ({command: process.execPath, args: [program]}),
    env: {
      PATH: process.env.PATH ?? '',
      ELECTRON_RUN_AS_NODE: '1',
      OPENAI_API_KEY: 'sk-outranks-the-plan',
      CODEX_HOME: '/Users/sam/.codex',
      ...fakeCodexEnv(
        recordings.map(name =>
          path.isAbsolute(name) ? name : path.join(RECORDINGS, name)
        ),
        reports,
        {workingCopy, ...behavior}
      ),
    },
    whenIdle: idle.whenIdle,
  })

  const treeId = crypto.randomUUID()

  const vendorProgram: SignInRequest = {
    program: {
      path: path.dirname(fake.program),
      build: {
        url: 'https://example.com/codex.tar.gz',
        sha256: '0'.repeat(64),
        size: 1,
        archive: {format: 'tar.gz', entrypoint: 'codex.mjs'},
      },
    },
    configDir,
    developerDir: path.join(configDir, 'developer'),
    gitFolder: path.join(configDir, 'git'),
  }

  async function reply(
    text: string,
    session: SessionRef | ReplySession | null = null,
    {
      stopAfter = Infinity,
      model = MODEL,
      compactionSettings = DEFAULT_COMPACTION_SETTINGS,
      thread = [],
      subagentIds = [],
      attachments = [],
      systemPromptChanged = false,
      tools = DEFAULT_TREE_TOOLS,
      onFirstText,
      stopWhen,
      ...asking
    }: {
      stopAfter?: number
      stopWhen?: (events: Streamed[]) => boolean
      onFirstText?: () => Promise<void>
      model?: string
      compactionSettings?: CompactionSettings
      thread?: Thread
      subagentIds?: string[]
      attachments?: HostAttachment[]
      systemPromptChanged?: boolean
      tools?: TreeTools
      mcpServers?: McpServerConfig[]
      permissionMode?: PermissionMode
      grants?: ApprovalGrant[]
      answer?: ApprovalAnswer | 'stop'
      inTree?: string
      hiddenFolders?: string[]
      treesFolder?: string
      workingCopiesFolder?: string
      attachmentFolders?: ReplyRequest['attachmentFolders']
    } = {}
  ) {
    const {
      permissionMode,
      grants,
      answer,
      inTree,
      hiddenFolders,
      treesFolder,
      workingCopiesFolder,
      attachmentFolders,
      mcpServers,
    } = {
      permissionMode: 'full-access',
      grants: [],
      answer: 'allow-once',
      inTree: treeId,
      hiddenFolders: [],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
      attachmentFolders: {
        own: '/tree-attachments/own',
        all: '/tree-attachments',
      },
      mcpServers: [],
      ...asking,
    } satisfies typeof asking

    const replyId = crypto.randomUUID()
    const events: Streamed[] = []
    let deltas = 0
    let stopped = false

    async function seen(event: Streamed) {
      if (event.type === 'APPROVAL_REQUESTED') {
        await answerCard(replyId, event.approvalId, answer)
      }

      if (!stopped && stopWhen?.(events)) {
        stopped = true
        await driver.stop(replyId)
      }

      if (event.type !== 'TEXT_DELTA') return

      deltas += 1

      if (deltas === 1) await onFirstText?.()

      if (deltas === stopAfter) await driver.stop(replyId)
    }

    for await (const event of driver.startReply({
      treeId: inTree,
      replyId,
      model,
      systemPrompt: SYSTEM_PROMPT,
      prompt: {text, attachments, messageId: crypto.randomUUID()},
      vendorProgram,
      workingCopy,
      session: session && {type: 'continue', ...session},
      thread,
      subagentIds,
      compactionSettings,
      systemPromptChanged,
      tools,
      permissionMode,
      hiddenFolders,
      treesFolder,
      workingCopiesFolder,
      attachmentFolders,
      mcpServers,
      skills: [],
      skillRoots: [],
      grants,
    })) {
      events.push(event)
      await seen(event)
    }

    return events
  }

  async function answerCard(
    replyId: string,
    approvalId: string,
    answer: ApprovalAnswer | 'stop'
  ) {
    await (answer === 'stop'
      ? driver.stop(replyId)
      : driver.answerApproval(approvalId, answer))
  }

  function reportsSoFar() {
    return fs
      .readdirSync(reports)
      .toSorted((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
      .map(file =>
        FakeCodexRunSchema.parse(
          JSON.parse(fs.readFileSync(path.join(reports, file), 'utf8'))
        )
      )
  }

  async function allClosed() {
    idle.pass()
    await expect
      .poll(() => reportsSoFar().every(report => report.ended !== null))
      .toBe(true)
  }

  // Windows can't remove a folder while a `codex` still runs in it.
  cleanUps.push(async () => {
    idle.pass()
    await Promise.all(exits)
    changedSettings.push(
      ...reportsSoFar().flatMap(report => report.changed ?? [])
    )
  })

  async function cut(sessionId: string, keptTurn: string, dropFrom: string) {
    return driver.cutSession({
      session: {
        type: 'cut',
        sessionId,
        messageId: keptTurn,
        keepThrough: keptTurn,
        dropFrom,
      },
      subagentIds: [],
      vendorProgram,
    })
  }

  return {
    configDir,
    workingCopy,
    store,
    driver,
    vendorProgram,
    reply,
    cut,
    reports: reportsSoFar,
    environments,
    developerTools,
    allClosed,
  }
}

function recordedIn(events: Streamed[]) {
  const recorded = events.find(
    (event): event is ReplyRecorded => event.type === 'REPLY_RECORDED'
  )

  if (!recorded) throw new Error('The Reply was not recorded')

  return recorded.session
}

function promptRecordedIn(events: Streamed[]) {
  const recorded = events.find(
    (event): event is PromptRecorded => event.type === 'PROMPT_RECORDED'
  )

  if (!recorded) throw new Error('The Prompt was not recorded')

  return recorded.session
}

function droppedIn(events: Streamed[]) {
  return events.some(event => event.type === 'PROMPT_DROPPED')
}

function shown(events: Streamed[]) {
  return events.filter(isReplyEvent).reduce(foldReplyEvent, NEW_REPLY)
}

function textOf(events: Streamed[]) {
  return shown(events)
    .content.flatMap(part => (part.type === 'text' ? [part.text] : []))
    .join('')
}

const FIRST_PROMPT = 'Say hi in three words.'
const SECOND_PROMPT = 'Now say bye in three words.'
const THIRD_PROMPT = 'What was the first thing I asked you?'
const FORK_PROMPT = 'What was the last thing I asked you?'

it('streams a Reply, records where Codex saved it, and reports its Context size', async () => {
  const codex = await setUp(['started.ndjson'])

  const events = await codex.reply(FIRST_PROMPT)

  const turn = STARTED.turn(0)

  expect(events.filter(event => event.type === 'TEXT_DELTA').length).toBe(
    turn.deltas.length
  )
  expect(textOf(events)).toBe(turn.text)
  expect(shown(events).contextSize).toBe(turn.contextSizes.at(-1))
  expect(shown(events).contextWindow).toBe(turn.contextWindow)
  expect(events.slice(-2)).toEqual([
    expect.objectContaining({
      type: 'REPLY_RECORDED',
      model: MODEL,
      session: {sessionId: THREAD_ID, messageId: FIRST_TURN},
    }),
    expect.objectContaining({type: 'RUN_FINISHED', status: 'complete'}),
  ])
  const {projectKey, sessionId} = folderOf(THREAD_ID)

  expect([...codex.store.filesOf(projectKey, sessionId).keys()]).toEqual([
    ROLLOUT,
  ])
})

it('shows a file change and a command as tool calls with their results, the text after them a part of its own', async () => {
  const codex = await setUp(['tools.ndjson'])
  const events = await codex.reply('Write notes.txt, then cat it.')
  const [before, after] = TOOLS.turn(0).messages

  const command = toolCallsOf(events).find(
    call => call.toolName === 'commandExecution'
  )

  expect(shown(events).content).toEqual([
    {type: 'text', text: before},
    {
      type: 'tool-call',
      toolCallId: expect.any(String),
      toolName: 'fileChange',
      args: expect.stringContaining('notes.txt'),
      result: {
        content: expect.stringMatching(/^add \S+\/notes\.txt$/),
        isError: false,
      },
    },
    {
      type: 'tool-call',
      toolCallId: expect.any(String),
      toolName: 'commandExecution',
      args: expect.stringContaining('cat notes.txt'),
      result: {
        content: TOOLS.commandOutput(command?.toolCallId ?? '') ?? '',
        isError: false,
      },
    },
    {type: 'text', text: after},
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('runs codex in its own CODEX_HOME, updater off and nothing that outranks the plan', async () => {
  const codex = await setUp(['started.ndjson'])
  await codex.reply(FIRST_PROMPT)

  const [report] = codex.reports()

  expect(report?.args.join(' ')).toContain(
    '-c check_for_update_on_startup=false'
  )
  expect(report?.home).toBe(codex.configDir)
  expect(report?.cwd).toBe(codex.configDir)
  expect(report?.vendorVariables).toEqual(['CODEX_HOME'])
})

it('starts codex with project docs off and in its own `CODEX_HOME`, so neither an `AGENTS.md` nor the user’s `config.toml` loads', async () => {
  const codex = await setUp(['started.ndjson'])
  await codex.reply(FIRST_PROMPT)

  const [report] = codex.reports()

  expect(report?.args.join(' ')).toContain('-c project_doc_max_bytes=0')
  expect(report?.home).toBe(codex.configDir)
})

it('starts codex with Subagents on, leaving each thread to turn them off', async () => {
  const codex = await setUp(['started.ndjson'])
  await codex.reply(FIRST_PROMPT)

  const args = codex.reports()[0]?.args.join(' ')

  expect(args).not.toContain('multi_agent')
  expect(args).not.toContain('agents.enabled')
})

it('names the app’s developer folder to an app-server that starts on a Mac with no developer tools, and to none that starts on a Mac with them', async () => {
  const codex = await setUp(['started.ndjson', 'started.ndjson'])

  await codex.reply(FIRST_PROMPT)
  await codex.allClosed()
  codex.developerTools.present = false
  await codex.reply(FIRST_PROMPT)

  expect(codex.environments.map(env => env.DEVELOPER_DIR)).toEqual([
    undefined,
    codex.vendorProgram.developerDir,
  ])
  expect(
    codex.environments.flatMap(env =>
      Object.keys(env).filter(name => name.startsWith('GIT_'))
    )
  ).toEqual([])

  await codex.allClosed()
})

it('gives the app-server on Linux the PATH main read from the user’s login shell, with the app’s own folder last, its own PATH when main read none, and leaves other platforms’ PATH alone', async () => {
  const loginPath = ['/home/sam/.local/bin', '/usr/bin'].join(path.delimiter)
  const own = process.env.PATH ?? ''

  for (const [platform, sent] of [
    ['linux', loginPath],
    ['linux', undefined],
    ['darwin', loginPath],
    ['win32', loginPath],
  ] as const) {
    const codex = await setUp(['started.ndjson'], {
      platform,
      loginPath: Promise.resolve(sent),
    })

    await codex.reply(FIRST_PROMPT)
    await codex.allClosed()

    const first = platform === 'linux' && sent ? sent : own
    const expected = `${first}${path.delimiter}${codex.vendorProgram.gitFolder}`

    expect(codex.environments.map(env => env.PATH)).toEqual([expected])
  }
})

it('tells the app-server to run commands without a login shell on Linux, and to prefer MXC for its Sandbox on Windows, each on no other platform', async () => {
  const settings: [boolean, boolean][] = []

  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    const codex = await setUp(['started.ndjson'], {platform})
    await codex.reply(FIRST_PROMPT)
    const args = codex.reports()[0]?.args.join(' ') ?? ''
    settings.push([
      args.includes('-c allow_login_shell=false'),
      args.includes('-c features.prefer_mxc=true'),
    ])
    await codex.allClosed()
  }

  expect(settings).toEqual([
    [true, false],
    [false, false],
    [false, true],
  ])
})

it('gives the app-server none of git’s login settings, on any platform', async () => {
  const prompts: (string | undefined)[][] = []

  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    const codex = await setUp(['started.ndjson'], {platform})
    await codex.reply(FIRST_PROMPT)
    const [env] = codex.environments
    prompts.push([env?.GCM_INTERACTIVE, env?.GIT_TERMINAL_PROMPT])
    await codex.allClosed()
  }

  expect(prompts).toEqual([
    [undefined, undefined],
    [undefined, undefined],
    [undefined, undefined],
  ])
})

it('continues the Provider session in the app-server that has it loaded, then closes when idle', async () => {
  const codex = await setUp(['started.ndjson'])

  const first = await codex.reply(FIRST_PROMPT)
  const second = await codex.reply(SECOND_PROMPT, recordedIn(first))

  expect(textOf(second)).toBe(STARTED.turn(1).text)
  expect(recordedIn(second)).toEqual({
    sessionId: THREAD_ID,
    messageId: SECOND_TURN,
  })

  await codex.allClosed()
  const reports = codex.reports()

  expect(reports).toHaveLength(1)
  expect(reports[0]?.prompts).toEqual([FIRST_PROMPT, SECOND_PROMPT])
  expect(reports[0]?.methods).not.toContain('thread/resume')
  expect(reports[0]?.ended).toBe('input-closed')
})

const SIGNED_IN_SERVER: McpServerConfig = {
  id: 'remote',
  transport: {type: 'http', url: 'https://mcp.example.com/mcp', headers: {}},
}

function signingIn() {
  const threadId = 'sign-in-thread'
  const loginId = 'sign-in'
  const name = SIGNED_IN_SERVER.id

  const lines = [
    {kind: 'start', build: 'codex 0.163.0'},
    {kind: 'in', message: {id: 1, method: 'initialize', params: {}}},
    {kind: 'out', message: {id: 1, result: {}}},
    {kind: 'in', message: {method: 'initialized'}},
    {
      kind: 'in',
      message: {id: 2, method: 'thread/start', params: {ephemeral: true}},
    },
    {
      kind: 'out',
      message: {
        id: 2,
        result: {
          thread: {id: threadId, path: null, forkedFromId: null},
          model: MODEL,
        },
      },
    },
    {
      kind: 'in',
      message: {id: 3, method: 'mcpServer/oauth/login', params: {name}},
    },
    {
      kind: 'out',
      message: {
        id: 3,
        result: {
          authorizationUrl: 'https://mcp.example.com/authorize',
          loginId,
        },
      },
    },
    {
      kind: 'out',
      message: {
        method: 'mcpServer/oauthLogin/completed',
        params: {name, threadId, loginId, success: true},
      },
    },
    {
      kind: 'out',
      message: {
        method: 'mcpServer/startupStatus/updated',
        params: {threadId, name, status: 'ready', error: null},
      },
    },
    {
      kind: 'in',
      message: {id: 4, method: 'thread/unsubscribe', params: {threadId}},
    },
    {kind: 'out', message: {id: 4, result: {status: 'unsubscribed'}}},
    {kind: 'end'},
  ]

  const file = path.join(folder('uz-recording-'), 'signed-in.ndjson')
  fs.writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n'))

  return file
}

it('closes the app-server with a thread holding an MCP server once a sign-in to it works, and the next Prompt resumes the thread on a new one', async () => {
  const codex = await setUp(['started.ndjson', signingIn(), 'resumed.ndjson'], {
    skip: skipping(
      'The recordings ran with no MCP server: the test checks which app-server a Reply runs on.',
      'config'
    ),
  })

  const mcpServers = [SIGNED_IN_SERVER]
  const first = await codex.reply(FIRST_PROMPT, null, {mcpServers})

  const second = await codex.reply(SECOND_PROMPT, recordedIn(first), {
    mcpServers,
  })

  await codex.driver.mcpSignIn(
    {server: SIGNED_IN_SERVER, vendorProgram: codex.vendorProgram},
    () => undefined,
    new AbortController().signal
  )

  await expect
    .poll(() => codex.reports()[0]?.ended ?? null)
    .toBe('input-closed')

  const third = await codex.reply(THIRD_PROMPT, recordedIn(second), {
    mcpServers,
  })

  expect(textOf(third)).toBe(RESUMED.turn(0).text)
  expect(codex.reports()[2]?.methods).toContain('thread/resume')
})

it('closes the app-server with a thread holding an MCP server signed in to mid-Reply only once the Reply ends, and the next Prompt resumes the thread on a new one', async () => {
  const codex = await setUp(['started.ndjson', signingIn(), 'resumed.ndjson'], {
    skip: skipping(
      'The recordings ran with no MCP server: the test checks which app-server a Reply runs on.',
      'config'
    ),
  })

  const mcpServers = [SIGNED_IN_SERVER]
  const first = await codex.reply(FIRST_PROMPT, null, {mcpServers})

  const second = await codex.reply(SECOND_PROMPT, recordedIn(first), {
    mcpServers,
    onFirstText: async () =>
      codex.driver.mcpSignIn(
        {server: SIGNED_IN_SERVER, vendorProgram: codex.vendorProgram},
        () => undefined,
        new AbortController().signal
      ),
  })

  expect(textOf(second)).toBe(STARTED.turn(1).text)
  await expect
    .poll(() => codex.reports()[0]?.ended ?? null)
    .toBe('input-closed')

  const third = await codex.reply(THIRD_PROMPT, recordedIn(second), {
    mcpServers,
  })

  expect(textOf(third)).toBe(RESUMED.turn(0).text)
})

it('unsubscribes a thread forgotten after a Restore, and the next Prompt resumes it on the same app-server from the app’s copy, not the longer rollout left on disk', async () => {
  const codex = await setUp([startedThenResumed()])
  const {projectKey, sessionId} = folderOf(THREAD_ID)
  const saved = codex.store.filesOf(projectKey, sessionId)

  const first = await codex.reply(FIRST_PROMPT)
  const archived = saved.get(ROLLOUT)
  await codex.reply(SECOND_PROMPT, recordedIn(first))

  if (!archived) throw new Error('The app has no copy of the rollout')

  saved.set(ROLLOUT, archived)

  await codex.driver.forgetSessions({
    sessionIds: [THREAD_ID],
    vendorProgram: codex.vendorProgram,
  })

  const third = await codex.reply(THIRD_PROMPT, recordedIn(first))
  await codex.allClosed()

  expect(textOf(third)).toBe(RESUMED.turn(0).text)
  expect(codex.reports()).toHaveLength(1)
  expect(
    codex
      .reports()[0]
      ?.methods.filter(method =>
        ['thread/unsubscribe', 'thread/resume'].includes(method)
      )
  ).toEqual(['thread/unsubscribe', 'thread/resume'])
  expect(codex.reports()[0]?.resumedFrom.map(line => line.id)).toEqual([
    THREAD_ID,
    FIRST_TURN,
  ])
})

function linesOf(name: string) {
  return fs
    .readFileSync(path.join(RECORDINGS, name), 'utf8')
    .split('\n')
    .filter(Boolean)
}

function startedThenResumed() {
  const started = linesOf('started.ndjson')
  const resumed = linesOf('resumed.ndjson')

  const from = resumed.findIndex(line =>
    line.includes('"method":"skills/extraRoots/set"')
  )

  const unsubscribe = [
    {
      kind: 'in',
      message: {
        id: 90,
        method: 'thread/unsubscribe',
        params: {threadId: THREAD_ID},
      },
    },
    {kind: 'out', message: {id: 90, result: {status: 'unsubscribed'}}},
  ].map(step => JSON.stringify(step))

  const file = path.join(folder('uz-recording-'), 'started-resumed.ndjson')
  fs.writeFileSync(
    file,
    [...started.slice(0, -1), ...unsubscribe, ...resumed.slice(from)].join('\n')
  )

  return file
}

it('leaves alone a thread a Reply is running on when told to forget it, and the next Prompt continues it on the same app-server', async () => {
  const codex = await setUp(['started.ndjson'])

  const first = await codex.reply(FIRST_PROMPT, null, {
    onFirstText: async () =>
      codex.driver.forgetSessions({
        sessionIds: [THREAD_ID],
        vendorProgram: codex.vendorProgram,
      }),
  })

  const second = await codex.reply(SECOND_PROMPT, recordedIn(first))

  expect(textOf(second)).toBe(STARTED.turn(1).text)
  await codex.allClosed()
  expect(codex.reports()).toHaveLength(1)
})

it('resumes the Provider session from the app’s copy alone, written back under its own name, with no Compaction limit in its config for the default threshold', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp(['resumed.ndjson'], {store: opened.store})
  const third = await codex.reply(THIRD_PROMPT, recordedIn(second))

  expect(textOf(third)).toBe(RESUMED.turn(0).text)
  expect(recordedIn(third)).toEqual({
    sessionId: THREAD_ID,
    messageId: RESUMED_TURN,
  })
  expect(fs.existsSync(path.join(codex.configDir, ...ROLLOUT.split('/')))).toBe(
    true
  )

  const [report] = codex.reports()

  expect(report?.methods).toContain('thread/resume')
  expect(report?.threadConfigs).toEqual([DEFAULT_TOOLS_OFF])
  expect(report?.resumedFrom.map(line => line.id)).toEqual([
    THREAD_ID,
    FIRST_TURN,
    SECOND_TURN,
  ])
})

it('reports only its own turn’s token count, not the one a resume repeats or another Provider session’s', async () => {
  const crossed = edited('resumed.ndjson', text => {
    const lines = text.split('\n')

    const at = lines.findIndex(line =>
      line.includes(`"turnId":"${RESUMED_TURN}","tokenUsage"`)
    )

    const otherThread = lines[at]
      ?.replaceAll(THREAD_ID, FORKED_THREAD_ID)
      .replaceAll(RESUMED_TURN, FORKED_TURN)

    if (otherThread === undefined) throw new Error('No token count to copy')

    return lines.toSpliced(at, 0, otherThread).join('\n')
  })

  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp([crossed], {store: opened.store})
  const third = await codex.reply(THIRD_PROMPT, recordedIn(second))

  expect(third.filter(event => event.type === 'TOKENS')).toEqual(
    RESUMED.turn(0).contextSizes.map(contextSize =>
      expect.objectContaining({contextSize})
    )
  )
})

it('forks the Provider session through a mid-Thread Reply into a new thread with the Compaction threshold, from the app’s copy alone', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp(['forked.ndjson'], {
    store: opened.store,
    skip: skipping(
      'forked.ndjson forked with no Compaction threshold: the test checks that the driver sends one.',
      'config'
    ),
  })

  const forked = await codex.reply(
    FORK_PROMPT,
    {...recordedIn(first), type: 'fork'},
    {compactionSettings: {auto: true, threshold: 30_000}}
  )

  expect(textOf(forked)).toBe(FORKED.turn(0).text)
  expect(recordedIn(forked)).toEqual({
    sessionId: FORKED_THREAD_ID,
    messageId: FORKED_TURN,
  })

  const [report] = codex.reports()

  expect(report?.forkedThrough).toBe(FIRST_TURN)
  expect(report?.threadConfigs).toEqual([
    {model_auto_compact_token_limit: 30_000, ...DEFAULT_TOOLS_OFF},
  ])
  expect(report?.resumedFrom.map(line => line.id)).toEqual([
    THREAD_ID,
    FIRST_TURN,
    SECOND_TURN,
  ])

  const fork = folderOf(FORKED_THREAD_ID)

  expect([
    ...codex.store.filesOf(fork.projectKey, fork.sessionId).keys(),
  ]).toEqual([FORKED_ROLLOUT, ROLLOUT])

  const original = folderOf(THREAD_ID)

  expect([
    ...codex.store.filesOf(original.projectKey, original.sessionId).keys(),
  ]).toEqual([ROLLOUT])
})

it('shows only the message Codex starts over after a dropped connection', async () => {
  const codex = await setUp(['reconnected.ndjson'])

  const events = await codex.reply(
    'Make up a three-word ship name, put it on the first line, then write the numbers 1 to 50, one per line.'
  )

  expect(textOf(events)).toBe(RECONNECTED.turn(0).text)
  expect(shown(events).status).toBe('complete')
  expect(recordedIn(events)).toEqual({
    sessionId: RECONNECTED_THREAD_ID,
    messageId: RECONNECTED_TURN,
  })
})

function compactionsIn(events: Streamed[]) {
  return events.filter(event => event.type === 'CONTEXT_COMPACTED')
}

async function compactingThread(recording: string) {
  const codex = await setUp([recording])
  const filled = await codex.reply('Reply with the single word TEAL.')

  const compacting = await codex.reply(
    'Reply with the single word OTTER.',
    recordedIn(filled)
  )

  await codex.allClosed()

  return {filled, compacting}
}

it('unsubscribes a loaded thread and resumes it with a changed Compaction threshold', async () => {
  const codex = await setUp(['compaction-settings.ndjson'])

  const padded = await codex.reply('Reply with the single word TEAL.', null, {
    compactionSettings: {auto: true, threshold: 30_000},
  })

  const under = await codex.reply(
    'Reply with the single word OTTER.',
    recordedIn(padded),
    {compactionSettings: {auto: true, threshold: 30_000}}
  )

  const lowered = await codex.reply(
    'Reply with the single word HERON.',
    recordedIn(under),
    {compactionSettings: {auto: true, threshold: 20_000}}
  )

  await codex.allClosed()
  const [report] = codex.reports()

  expect(report?.threadConfigs).toEqual([
    {model_auto_compact_token_limit: 30_000, ...DEFAULT_TOOLS_OFF},
    {model_auto_compact_token_limit: 20_000, ...DEFAULT_TOOLS_OFF},
  ])
  expect(
    report?.methods.filter(method => method.startsWith('thread/'))
  ).toEqual([
    'thread/start',
    'thread/read',
    'thread/read',
    'thread/unsubscribe',
    'thread/resume',
    'thread/read',
  ])
  expect(compactionsIn(lowered)).toHaveLength(1)
  expect(textOf(lowered)).toBe(COMPACTION_SETTINGS.turn(2).text)
})

const RESUMED_ON_ANOTHER_THRESHOLD = skipping(
  'compaction-settings.ndjson resumed its thread to lower the Compaction threshold: the test checks the config the driver resumes it with for another change.',
  'config'
)

it('turns web search, Subagents, built-in Skills and remote plugins on or off as the Tools panel says, unsubscribing a loaded thread to change them', async () => {
  const codex = await setUp(['compaction-settings.ndjson'], {
    skip: RESUMED_ON_ANOTHER_THRESHOLD,
  })

  const lowered = {compactionSettings: {auto: true, threshold: 30_000}}

  const padded = await codex.reply(
    'Reply with the single word TEAL.',
    null,
    lowered
  )

  const under = await codex.reply(
    'Reply with the single word OTTER.',
    recordedIn(padded),
    lowered
  )

  const flipped = await codex.reply(
    'Reply with the single word HERON.',
    recordedIn(under),
    {
      ...lowered,
      tools: {
        ...DEFAULT_TREE_TOOLS,
        webSearch: false,
        subagents: false,
        chatgptBuiltInSkills: true,
        chatgptRemotePlugins: true,
      },
    }
  )

  await codex.allClosed()
  const [report] = codex.reports()

  expect(report?.threadConfigs).toEqual([
    {
      model_auto_compact_token_limit: 30_000,
      ...DEFAULT_TOOLS_OFF,
    },
    {
      model_auto_compact_token_limit: 30_000,
      web_search: 'disabled',
      'agents.enabled': false,
      'skills.bundled.enabled': true,
      'features.plugins': true,
      'features.apps': true,
    },
  ])
  expect(
    report?.methods.filter(method => method.startsWith('thread/'))
  ).toEqual([
    'thread/start',
    'thread/read',
    'thread/read',
    'thread/unsubscribe',
    'thread/resume',
    'thread/read',
  ])
  expect(textOf(flipped)).toBe(COMPACTION_SETTINGS.turn(2).text)
})

it('loads a thread again with no Compaction limit in its config to go back to Codex’s default', async () => {
  const codex = await setUp(['compaction-settings.ndjson'], {
    skip: RESUMED_ON_ANOTHER_THRESHOLD,
  })

  const lowered = {compactionSettings: {auto: true, threshold: 30_000}}

  const padded = await codex.reply(
    'Reply with the single word TEAL.',
    null,
    lowered
  )

  const under = await codex.reply(
    'Reply with the single word OTTER.',
    recordedIn(padded),
    lowered
  )

  await codex.reply('Reply with the single word HERON.', recordedIn(under))
  await codex.allClosed()

  expect(codex.reports()[0]?.threadConfigs).toEqual([
    {model_auto_compact_token_limit: 30_000, ...DEFAULT_TOOLS_OFF},
    DEFAULT_TOOLS_OFF,
  ])
})

it('reports a compaction Codex made inside a turn, with the thread it compacted', async () => {
  const {filled, compacting} = await compactingThread('compacted.ndjson')

  expect(compactionsIn(compacting)).toEqual([
    expect.objectContaining({
      sessionId: COMPACTED_THREAD_ID,
      boundaryId: null,
    }),
  ])
  expect(textOf(compacting)).toBe(COMPACTED.turn(1).text)
  expect(compactionsIn(filled)).toEqual([])
})

it('reports no compaction for one Codex started and never finished, as when it fails', async () => {
  const unfinished = edited('compacted.ndjson', text =>
    text
      .split('\n')
      .filter(
        line =>
          !line.includes('"method":"item/completed"') ||
          !line.includes('"type":"contextCompaction"')
      )
      .join('\n')
  )

  const {compacting} = await compactingThread(unfinished)

  expect(compactionsIn(compacting)).toEqual([])
  expect(textOf(compacting)).toBe(COMPACTED.turn(1).text)
})

it('stops a Reply where it is, records it, and continues the Provider session after it', async () => {
  const codex = await setUp(['stopped.ndjson'])

  const stopped = await codex.reply(
    'Count from 1 to 300, one number per line.',
    null,
    {
      stopAfter: 5,
    }
  )

  expect(textOf(stopped)).toBe(STOPPED.turn(0).deltas.join(''))
  expect(shown(stopped).status).toBe('stopped')
  expect(stopped.slice(-2)).toEqual([
    expect.objectContaining({
      type: 'REPLY_RECORDED',
      session: {sessionId: STOPPED_THREAD_ID, messageId: STOPPED_TURN},
    }),
    expect.objectContaining({type: 'RUN_FINISHED', status: 'stopped'}),
  ])
  const {projectKey, sessionId} = folderOf(STOPPED_THREAD_ID)

  expect([...codex.store.filesOf(projectKey, sessionId).keys()]).toEqual([
    STOPPED_ROLLOUT,
  ])

  const continued = await codex.reply(
    'What did I ask you to do? Answer in five words.',
    recordedIn(stopped)
  )

  expect(textOf(continued)).toBe(STOPPED.turn(1).text)
  expect(continued.at(-1)).toMatchObject({status: 'complete'})
  expect(recordedIn(continued)).toEqual({
    sessionId: STOPPED_THREAD_ID,
    messageId: AFTER_STOP_TURN,
  })

  await codex.allClosed()
  const [report] = codex.reports()

  expect(report?.interrupts.map(({turnId}) => turnId)).toEqual([STOPPED_TURN])
  expect(report?.ended).toBe('input-closed')
})

it('rewinds the loaded thread to the Reply a Retry answers, keeping both rollouts', async () => {
  const codex = await setUp(['reverted.ndjson'])

  const hi = await codex.reply(FIRST_PROMPT)
  const bye = await codex.reply(SECOND_PROMPT, recordedIn(hi))

  expect(recordedIn(hi)).toEqual({
    sessionId: REWOUND_THREAD_ID,
    messageId: HI_TURN,
  })
  expect(recordedIn(bye)).toEqual({
    sessionId: REWOUND_THREAD_ID,
    messageId: BYE_TURN,
  })

  const oldRollout = path.join(codex.configDir, ...REWOUND_ROLLOUT.split('/'))
  fs.appendFileSync(oldRollout, `${JSON.stringify({type: 'written-after'})}\n`)
  const onDisk = fs.readFileSync(oldRollout)

  const retried = await codex.reply(
    'What was the last thing I asked you? Just the words.',
    {...recordedIn(hi), type: 'rewind'}
  )

  expect(textOf(retried)).toBe(REWOUND.turn(2).text)
  expect(recordedIn(retried)).toEqual({
    sessionId: REWOUND_THREAD_ID,
    messageId: RETRIED_TURN,
  })

  const [report] = codex.reports()

  expect(report?.reverted).toBe(BYE_TURN)
  const {projectKey, sessionId} = folderOf(REWOUND_THREAD_ID)
  const kept = codex.store.filesOf(projectKey, sessionId)

  expect([...kept.keys()]).toEqual([REWOUND_ROLLOUT, REVERTED_ROLLOUT])
  expect(
    Buffer.from(kept.get(REWOUND_ROLLOUT)?.base64 ?? '', 'base64')
  ).toEqual(onDisk)
})

function retriedTwice() {
  return edited('reverted.ndjson', text => {
    const lines = text.split('\n').filter(Boolean)

    const revert = lines.findIndex(line =>
      line.includes('"method":"thread/revert"')
    )

    const retry = lines.findLastIndex(
      (line, at) =>
        at < revert && line.includes('"method":"skills/extraRoots/set"')
    )

    const end = lines.findIndex(line => line === '{"kind":"end"}')

    return [
      ...lines.slice(0, end),
      ...lines.slice(retry, end),
      ...lines.slice(end),
    ].join('\n')
  })
}

it('rewinds a loaded thread past the first Retry’s Reply when the same Reply is retried again', async () => {
  const codex = await setUp([retriedTwice()])
  const hi = await codex.reply(FIRST_PROMPT)
  await codex.reply(SECOND_PROMPT, recordedIn(hi))
  const retry = {...recordedIn(hi), type: 'rewind'} as const
  const prompt = 'What was the last thing I asked you? Just the words.'

  await codex.reply(prompt, retry)
  const again = await codex.reply(prompt, retry)

  expect(again.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.reverted).toBe(RETRIED_TURN)
})

it('resumes a Retry from the app’s copy when the thread isn’t loaded, with nothing to revert', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp(['resumed.ndjson'], {store: opened.store})
  extendSavedRollout(opened.store, codex.configDir, 'failed')

  const third = await codex.reply(THIRD_PROMPT, {
    ...recordedIn(second),
    type: 'rewind',
  })

  expect(textOf(third)).toBe(RESUMED.turn(0).text)
  expect(third.at(-1)).toMatchObject({status: 'complete'})

  const [report] = codex.reports()

  expect(report?.methods).toContain('thread/resume')
  expect(report?.reverted).toBeNull()
  expect(report?.resumedFrom.map(line => line.id)).toEqual([
    THREAD_ID,
    FIRST_TURN,
    SECOND_TURN,
  ])
})

function resumedThenReverted() {
  const reverted = ROLLOUT.replace('.jsonl', '_reverted.jsonl')

  return edited('resumed.ndjson', text => {
    const recorded = text.split('\n')
    const read = answerTo(recorded, 'thread/read')

    const lines = recorded.map((line, at) =>
      at === read
        ? line.replace(path.basename(ROLLOUT), path.basename(reverted))
        : line
    )

    const resumed = answerTo(lines, 'thread/resume')

    return lines
      .toSpliced(
        resumed + 1,
        0,
        JSON.stringify({
          kind: 'in',
          message: {
            id: 99,
            method: 'thread/revert',
            params: {threadId: THREAD_ID, beforeTurnId: 'failed'},
          },
        }),
        JSON.stringify({
          kind: 'out',
          message: {
            id: 99,
            result: {
              thread: {
                id: THREAD_ID,
                path: `/codex-home/${reverted}`,
                forkedFromId: null,
              },
              turnsBackwardsCursor: null,
              itemsBackwardsCursor: null,
            },
          },
        })
      )
      .join('\n')
  })
}

it('cuts a Retry’s unloaded thread before the failed turn, from Codex’s longer rollout, and keeps that rollout', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp([resumedThenReverted()], {store: opened.store})

  const rollout = extendSavedRollout(
    opened.store,
    codex.configDir,
    'interrupted',
    'failed'
  )

  const onDisk = fs.readFileSync(rollout)

  const retried = await codex.reply(THIRD_PROMPT, {
    ...recordedIn(second),
    type: 'cut',
    keepThrough: 'interrupted',
    dropFrom: 'failed',
  })

  expect(retried.at(-1)).toMatchObject({status: 'complete'})

  const [report] = codex.reports()

  expect(report?.resumedFrom.map(line => line.id)).toEqual([
    THREAD_ID,
    FIRST_TURN,
    SECOND_TURN,
    'interrupted',
    'failed',
  ])
  expect(report?.reverted).toBe('failed')
  expect(report?.contexts).toEqual([
    [THREAD_ID, FIRST_TURN, SECOND_TURN, 'interrupted'],
  ])
  const {projectKey, sessionId} = folderOf(THREAD_ID)
  const saved = codex.store.filesOf(projectKey, sessionId).get(ROLLOUT)
  expect(
    Buffer.from(saved?.base64 ?? '', 'base64').subarray(0, onDisk.length)
  ).toEqual(onDisk)
})

it('doesn’t cut again when Codex stops after the cut and a new app-server takes the Retry', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp([resumedThenReverted(), 'resumed.ndjson'], {
    store: opened.store,
    exitAt: 'turn/start',
    exits: 1,
  })

  extendSavedRollout(opened.store, codex.configDir, 'interrupted', 'failed')

  const retried = await codex.reply(THIRD_PROMPT, {
    ...recordedIn(second),
    type: 'cut',
    keepThrough: 'interrupted',
    dropFrom: 'failed',
  })

  expect(retried.at(-1)).toMatchObject({status: 'complete'})
  expect(droppedIn(retried)).toBe(true)
  const [cut, fresh] = codex.reports()

  expect(cut?.reverted).toBe('failed')
  expect(fresh?.methods).not.toContain('thread/revert')
})

function resumedThenRevertRefused(turnIds: string[]) {
  return edited('resumed.ndjson', text => {
    const lines = text.split('\n')
    const resumed = answerTo(lines, 'thread/resume')

    return lines
      .toSpliced(
        resumed + 1,
        0,
        ...[
          {
            kind: 'in',
            message: {
              id: 99,
              method: 'thread/revert',
              params: {threadId: THREAD_ID, beforeTurnId: 'failed'},
            },
          },
          {
            kind: 'out',
            message: {
              id: 99,
              error: {code: -32600, message: 'turn not found: failed'},
            },
          },
          {
            kind: 'in',
            message: {
              id: 100,
              method: 'thread/turns/list',
              params: {
                threadId: THREAD_ID,
                cursor: null,
                itemsView: 'notLoaded',
              },
            },
          },
          {
            kind: 'out',
            message: {
              id: 100,
              result: {
                data: turnIds.map(id => ({id})),
                nextCursor: null,
                backwardsCursor: null,
              },
            },
          },
        ].map(step => JSON.stringify(step))
      )
      .join('\n')
  })
}

it('counts a Retry’s cut as made when Codex no longer has the failed turn', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp(
    [resumedThenRevertRefused([FIRST_TURN, SECOND_TURN, 'interrupted'])],
    {store: opened.store}
  )

  extendSavedRollout(opened.store, codex.configDir, 'interrupted')

  const retried = await codex.reply(THIRD_PROMPT, {
    ...recordedIn(second),
    type: 'cut',
    keepThrough: 'interrupted',
    dropFrom: 'failed',
  })

  expect(retried.at(-1)).toMatchObject({status: 'complete'})
  expect(droppedIn(retried)).toBe(true)
})

it('fails a Retry whose cut Codex refuses while it still has the failed turn', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  const second = await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const codex = await setUp(
    [
      resumedThenRevertRefused([
        FIRST_TURN,
        SECOND_TURN,
        'interrupted',
        'failed',
      ]),
    ],
    {store: opened.store}
  )

  extendSavedRollout(opened.store, codex.configDir, 'interrupted', 'failed')

  const retried = await codex.reply(THIRD_PROMPT, {
    ...recordedIn(second),
    type: 'cut',
    keepThrough: 'interrupted',
    dropFrom: 'failed',
  })

  expect(retried.at(-1)).toMatchObject({
    status: 'failed',
    failure: {message: 'turn not found: failed'},
  })
  expect(droppedIn(retried)).toBe(false)
})

it('fails the Reply when the app has no copy of the Provider session', async () => {
  const codex = await setUp(['resumed.ndjson'])

  const events = await codex.reply(THIRD_PROMPT, {
    sessionId: THREAD_ID,
    messageId: SECOND_TURN,
  })

  expect(events.at(-1)).toEqual(
    expect.objectContaining({
      type: 'RUN_FINISHED',
      status: 'failed',
      failure: {
        code: 'provider-error',
        message: `no rollout found for thread id ${THREAD_ID}`,
      },
    })
  )
  expect(events.some(event => event.type === 'REPLY_RECORDED')).toBe(false)
})

const REFUSED = 'Input exceeds the maximum length of 1048576 characters.'

function refusedOverCap(counts: {max_chars: unknown; actual_chars: unknown}) {
  return edited('started.ndjson', text => {
    const lines = text.split('\n')
    const answered = answerTo(lines, 'turn/start')

    return [
      ...lines.slice(0, answered),
      JSON.stringify({
        kind: 'out',
        message: {
          id: idOf(lines, 'turn/start'),
          error: {
            code: -32_602,
            data: {input_error_code: 'input_too_large', ...counts},
            message: REFUSED,
          },
        },
      }),
      JSON.stringify({kind: 'end'}),
    ].join('\n')
  })
}

it('fails the Reply as too long, with both counts, when Codex refuses a Prompt over its text cap', async () => {
  const codex = await setUp([
    refusedOverCap({max_chars: 1_048_576, actual_chars: 1_048_577}),
  ])

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.map(event => event.type)).toEqual([
    'RUN_STARTED',
    'RUN_FINISHED',
  ])
  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {
      code: 'too-long',
      message: REFUSED,
      promptChars: 1_048_577,
      maxPromptChars: 1_048_576,
    },
  })
  await codex.allClosed()
})

it('fails the Reply as too long, without counts, when Codex refuses a Prompt over its text cap with a malformed count', async () => {
  const codex = await setUp([
    refusedOverCap({max_chars: '1048576', actual_chars: 1_048_577}),
  ])

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.at(-1)).toEqual(
    expect.objectContaining({
      status: 'failed',
      failure: {code: 'too-long', message: REFUSED},
    })
  )
  await codex.allClosed()
})

it('fails the Reply when a new Codex also stops before answering', async () => {
  const codex = await setUp(['started.ndjson', 'started.ndjson'], {
    exitAt: 'turn/start',
  })

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.at(-1)).toEqual(
    expect.objectContaining({
      status: 'failed',
      failure: {
        code: 'program-crashed',
        message: 'Codex stopped before it answered.',
      },
    })
  )
  expect(codex.reports().map(report => report.ended)).toEqual([
    'exited',
    'exited',
  ])
})

it('fails the Reply as a crash, keeping its text, when Codex stops mid-stream', async () => {
  const codex = await setUp(['started.ndjson'], {
    exitAt: 'thread/tokenUsage/updated',
  })

  const events = await codex.reply(FIRST_PROMPT)

  expect(textOf(events)).toBe(STARTED.turn(0).text)
  expect(promptRecordedIn(events)).toEqual({
    sessionId: THREAD_ID,
    messageId: FIRST_TURN,
  })
  expect(events.at(-1)).toEqual(
    expect.objectContaining({
      status: 'failed',
      failure: {
        code: 'program-crashed',
        message: 'Codex stopped before finishing this Reply.',
      },
    })
  )
  expect(events.some(event => event.type === 'REPLY_RECORDED')).toBe(false)
  expect(codex.reports()).toHaveLength(1)
})

it('fails the Reply when the app can’t save its rollout, and still closes Codex once idle', async () => {
  const codex = await setUp(['started.ndjson'], {
    store: fakeStore({'save-files': 'database or disk is full'}),
  })

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.some(event => event.type === 'REPLY_RECORDED')).toBe(false)
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {code: 'disk-full'},
  })
  await codex.allClosed()
})

const LIMIT_REFUSED = {
  message:
    'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 8:01 AM.',
  codexErrorInfo: 'usageLimitExceeded',
  additionalDetails: null,
  misalignment: null,
}

function sentOut(message: {method: string; params: unknown}) {
  return JSON.stringify({kind: 'out', message})
}

function refusedAtLimit() {
  const {primary, secondary} = STARTED.rateLimits()
  const at = {threadId: THREAD_ID, turnId: FIRST_TURN}

  const refusal = [
    sentOut({
      method: 'account/rateLimits/updated',
      params: {
        rateLimits: {
          limitId: 'codex',
          limitName: null,
          normalModelSlug: null,
          primary: {...primary, usedPercent: 100},
          secondary,
          credits: null,
          individualLimit: null,
          spendControlReached: null,
          planType: null,
          rateLimitReachedType: 'rate_limit_reached',
        },
      },
    }),
    sentOut({
      method: 'thread/status/changed',
      params: {threadId: THREAD_ID, status: {type: 'systemError'}},
    }),
    sentOut({
      method: 'error',
      params: {willRetry: false, error: LIMIT_REFUSED, ...at},
    }),
    sentOut({
      method: 'turn/completed',
      params: {
        threadId: THREAD_ID,
        turn: {
          id: FIRST_TURN,
          rootTurnId: FIRST_TURN,
          items: [],
          itemsView: 'notLoaded',
          status: 'failed',
          error: LIMIT_REFUSED,
          startedAt: 1_797_300_972,
          completedAt: 1_797_300_973,
          durationMs: 155,
        },
      },
    }),
  ]

  return edited('started.ndjson', text => {
    const lines = text.split('\n')
    const from = lines.findIndex(line => line.includes('"type":"agentMessage"'))

    const to = lines.findIndex(line =>
      line.includes('"method":"turn/completed"')
    )

    return lines.toSpliced(from, to - from + 1, ...refusal).join('\n')
  })
}

it('fails a Reply refused at a usage limit as limit-reached at the full window’s reset, and reports that window full', async () => {
  const {primary, secondary} = STARTED.rateLimits()
  vi.useFakeTimers({toFake: ['Date'], now: new Date('2026-10-23T09:00:00Z')})
  const codex = await setUp([refusedAtLimit()])
  const reports: UsageReport[] = []
  codex.driver.onUsage(report => reports.push(report))

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {
      code: 'limit-reached',
      message: LIMIT_REFUSED.message,
      resetsAt: LIMIT_LIFTS,
    },
  })
  expect(reports).toEqual([
    {
      windows: [
        windowOf('primary', {...primary, usedPercent: 100}),
        windowOf('secondary', secondary),
      ],
      partial: true,
      onCredits: false,
      readable: true,
    },
  ])
})

it('lets a Turn running when its window fills finish complete, and reports that window full', async () => {
  const {primary, secondary} = STARTED.rateLimits()

  const filledMidTurn = edited('started.ndjson', text => {
    const lines = text.split('\n')

    const from = lines.findIndex(line =>
      line.includes('account/rateLimits/updated')
    )

    const full = (lines[from] ?? '')
      .replace(/"usedPercent":[\d.]+/u, '"usedPercent":100')
      .replace(
        '"rateLimitReachedType":null',
        '"rateLimitReachedType":"rate_limit_reached"'
      )

    const to = lines.findIndex(line =>
      line.includes('"method":"item/agentMessage/delta"')
    )

    return lines
      .toSpliced(from, 1)
      .toSpliced(to + 1, 0, full)
      .join('\n')
  })

  const codex = await setUp([filledMidTurn])
  const reports: UsageReport[] = []
  codex.driver.onUsage(report => reports.push(report))

  const events = await codex.reply(FIRST_PROMPT)

  expect(textOf(events)).toBe(STARTED.turn(0).text)
  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(reports).toEqual([
    {
      windows: [
        windowOf('primary', {...primary, usedPercent: 100}),
        windowOf('secondary', secondary),
      ],
      partial: true,
      onCredits: false,
      readable: true,
    },
  ])
})

it('names a workspace out of credits a reached limit, with no reset time, though a window is full', async () => {
  const limited = edited('started.ndjson', text =>
    text
      .replace(/"usedPercent":[\d.]+/u, '"usedPercent":100')
      .replace(
        '"rateLimitReachedType":null',
        '"rateLimitReachedType":"workspace_owner_credits_depleted"'
      )
      .replace(
        '"status":"completed","error":null',
        '"status":"failed","error":{"message":"Your workspace is out of credits.","codexErrorInfo":"usageLimitExceeded"}'
      )
  )

  vi.useFakeTimers({toFake: ['Date'], now: new Date('2026-10-23T09:00:00Z')})
  const codex = await setUp([limited])

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'limit-reached'},
  })
  expect(events.at(-1)).not.toHaveProperty('failure.resetsAt')
})

it('names when a limit lifts by a full window a later update leaves out', async () => {
  const limited = edited('started.ndjson', text => {
    const lines = text
      .replace(/"usedPercent":[\d.]+/u, '"usedPercent":100')
      .replace(
        '"status":"completed","error":null',
        '"status":"failed","error":{"message":"You’ve hit your usage limit.","codexErrorInfo":"usageLimitExceeded"}'
      )
      .split('\n')

    const at = lines.findIndex(line =>
      line.includes('account/rateLimits/updated')
    )

    return lines
      .toSpliced(
        at + 1,
        0,
        JSON.stringify({
          kind: 'out',
          message: {
            method: 'account/rateLimits/updated',
            params: {rateLimits: {primary: null, secondary: null}},
          },
        })
      )
      .join('\n')
  })

  vi.useFakeTimers({toFake: ['Date'], now: new Date('2026-10-23T09:00:00Z')})
  const codex = await setUp([limited])

  const events = await codex.reply(FIRST_PROMPT)

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'limit-reached', resetsAt: LIMIT_LIFTS},
  })
})

function windowOf(
  id: string,
  {
    usedPercent,
    windowDurationMins,
    resetsAt,
  }: ReturnType<typeof STARTED.rateLimits>['primary']
) {
  return {
    id,
    minutes: windowDurationMins,
    model: null,
    usedPercent,
    resetsAt: new Date(resetsAt * 1000).toISOString(),
  }
}

it('reports the windows each rate-limit update in a Reply carries, leaving out the ones it doesn’t', async () => {
  const {primary, secondary} = STARTED.rateLimits()

  const updated = edited('started.ndjson', text => {
    const lines = text.split('\n')

    const at = lines.findIndex(line =>
      line.includes('account/rateLimits/updated')
    )

    return lines
      .toSpliced(
        at + 1,
        0,
        JSON.stringify({
          kind: 'out',
          message: {
            method: 'account/rateLimits/updated',
            params: {rateLimits: {primary: null, secondary}},
          },
        })
      )
      .join('\n')
  })

  const codex = await setUp([updated])
  const reports: UsageReport[] = []
  codex.driver.onUsage(report => reports.push(report))

  await codex.reply(FIRST_PROMPT)

  const pushed = {partial: true, onCredits: false, readable: true}

  expect(reports).toEqual([
    {
      ...pushed,
      windows: [windowOf('primary', primary), windowOf('secondary', secondary)],
    },
    {...pushed, windows: [windowOf('secondary', secondary)]},
  ])
})

it('reports no windows from a rate-limit update for a bucket other than the plan’s', async () => {
  const otherBucket = edited('started.ndjson', text =>
    text.replaceAll('"limitId":"codex"', '"limitId":"codex_other"')
  )

  const codex = await setUp([otherBucket])
  const reports: UsageReport[] = []
  codex.driver.onUsage(report => reports.push(report))

  await codex.reply(FIRST_PROMPT)

  expect(reports).toEqual([])
})

it('reads every window on an app-server that closes once idle, when asked or not', async () => {
  const codex = await setUp(['usage-read.ndjson', 'usage-read.ndjson'])
  const reports: UsageReport[] = []
  codex.driver.onUsage(report => reports.push(report))

  await codex.driver.readUsage(codex.vendorProgram, false)
  await codex.allClosed()
  await codex.driver.readUsage(codex.vendorProgram, true)

  const {primary, secondary} = USAGE_READ.readRateLimits()

  const read = {
    windows: [windowOf('primary', primary), windowOf('secondary', secondary)],
    partial: false,
    onCredits: false,
    readable: true,
  }

  expect(reports).toEqual([read, read])
  expect(codex.reports().map(report => report.ended)).toEqual([
    'input-closed',
    null,
  ])
})

it('takes the Prompt to a new app-server when the last one stopped unheard', async () => {
  const codex = await setUp(['started.ndjson', 'started.ndjson'], {
    exitAt: 'turn/start',
    exits: 1,
  })

  const events = await codex.reply(FIRST_PROMPT)

  expect(textOf(events)).toBe(STARTED.turn(0).text)
  expect(events.at(-1)).toMatchObject({status: 'complete'})
  const [stopped, fresh] = codex.reports()

  expect(stopped?.ended).toBe('exited')
  expect(fresh?.prompts).toEqual([FIRST_PROMPT])
})

it('fails the Reply rather than send the Prompt again when Codex stops after accepting it', async () => {
  const codex = await setUp(['started.ndjson', 'started.ndjson'], {
    exitAt: 'turn/started',
    exits: 1,
  })

  const events = await codex.reply(FIRST_PROMPT)

  expect(promptRecordedIn(events)).toEqual({
    sessionId: THREAD_ID,
    messageId: FIRST_TURN,
  })
  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'program-crashed'},
  })
  const reports = codex.reports()

  expect(reports).toHaveLength(1)
  expect(reports[0]?.prompts).toEqual([FIRST_PROMPT])
})

function openedAt(threadId: string, rollout: string) {
  return {id: threadId, path: `/codex-home/${rollout}`, forkedFromId: null}
}

function revertTo(threadId: string, rollout: string) {
  return [
    {
      kind: 'in',
      message: {
        id: 98,
        method: 'thread/revert',
        params: {threadId, beforeTurnId: 'recorded'},
      },
    },
    {
      kind: 'out',
      message: {
        id: 98,
        result: {
          thread: openedAt(threadId, rollout),
          turnsBackwardsCursor: null,
          itemsBackwardsCursor: null,
        },
      },
    },
  ]
}

function readOf(threadId: string, rollout: string) {
  return [
    {kind: 'in', message: {id: 99, method: 'thread/read', params: {threadId}}},
    {
      kind: 'out',
      message: {id: 99, result: {thread: openedAt(threadId, rollout)}},
    },
  ]
}

function reloadOf(threadId: string, rollout: string) {
  return [
    {
      kind: 'in',
      message: {id: 96, method: 'thread/unsubscribe', params: {threadId}},
    },
    {kind: 'out', message: {id: 96, result: {status: 'unsubscribed'}}},
    {
      kind: 'in',
      message: {id: 97, method: 'thread/resume', params: {threadId}},
    },
    {
      kind: 'out',
      message: {
        id: 97,
        result: {thread: openedAt(threadId, rollout), model: MODEL},
      },
    },
  ]
}

function withSteps(
  name: string,
  after: {method: string; nth?: number},
  steps: object[],
  {rest}: {rest: boolean}
) {
  return edited(name, text => {
    const lines = text.split('\n').filter(Boolean)
    const at = answerTo(lines, after.method, after.nth)

    return [
      ...lines.slice(0, at + 1),
      ...steps.map(step => JSON.stringify(step)),
      ...(rest ? lines.slice(at + 1) : ['{"kind":"end"}']),
    ].join('\n')
  })
}

const CUT_ROLLOUT = ROLLOUT.replace('.jsonl', '_cut.jsonl')

it('keeps a loaded thread’s cut in the app’s copy, so a resume from it alone lacks the deleted Turns', async () => {
  const opened = await setUp([
    withSteps(
      'started.ndjson',
      {method: 'thread/read', nth: 1},
      [...revertTo(THREAD_ID, CUT_ROLLOUT), ...readOf(THREAD_ID, CUT_ROLLOUT)],
      {rest: false}
    ),
  ])

  const first = await opened.reply(FIRST_PROMPT)
  await opened.reply(SECOND_PROMPT, recordedIn(first))
  await expect(opened.cut(THREAD_ID, FIRST_TURN, SECOND_TURN)).resolves.toBe(
    true
  )
  await opened.allClosed()

  const codex = await setUp(['resumed.ndjson'], {store: opened.store})
  const next = await codex.reply(THIRD_PROMPT, recordedIn(first))

  expect(next.at(-1)).toMatchObject({status: 'complete'})
  const [report] = codex.reports()

  expect(report?.resumedFrom.map(line => line.id)).toEqual([
    THREAD_ID,
    FIRST_TURN,
  ])
  expect(report?.contexts).toEqual([[THREAD_ID, FIRST_TURN]])
})

it('cuts an unloaded thread from a mid-Thread Prompt, dropping every Turn after it, and keeps the cut in the app’s copy', async () => {
  const opened = await setUp(['thanked.ndjson'])
  const hi = await opened.reply(FIRST_PROMPT)
  const bye = await opened.reply(SECOND_PROMPT, recordedIn(hi))
  await opened.reply('Now say thanks in three words.', recordedIn(bye))
  await opened.allClosed()

  const cutter = await setUp(['cut.ndjson'], {store: opened.store})

  await expect(
    cutter.cut(THANKED_THREAD_ID, HELLO_TURN, promptRecordedIn(bye).messageId)
  ).resolves.toBe(true)
  await cutter.allClosed()
  const [cut] = cutter.reports()

  expect(cut?.resumedFrom.map(line => line.id)).toEqual([
    THANKED_THREAD_ID,
    HELLO_TURN,
    GOODBYE_TURN,
    THANKS_TURN,
  ])
  expect(cut?.reverted).toBe(GOODBYE_TURN)
  expect(cut?.ended).toBe('input-closed')

  const codex = await setUp(['cut-resumed.ndjson'], {store: opened.store})

  const next = await codex.reply(
    'What did I ask you to say? Just the words.',
    recordedIn(hi)
  )

  expect(next.at(-1)).toMatchObject({status: 'complete'})
  const [report] = codex.reports()

  expect(report?.resumedFrom.map(line => line.id)).toEqual([
    THANKED_THREAD_ID,
    HELLO_TURN,
  ])
  expect(report?.contexts).toEqual([[THANKED_THREAD_ID, HELLO_TURN]])
})

it('cuts an unloaded thread after writing each Subagent’s rollout back from the app’s copy and reading its thread, as a resume does', async () => {
  const [alpha] = SUBAGENT_SAVED.subagents()

  if (!alpha) throw new Error('The recording has a Subagent')

  const rollout = SUBAGENT_SAVED.rolloutOf(alpha.id)
  const opened = await setUp(['thanked.ndjson'])
  const hi = await opened.reply(FIRST_PROMPT)
  const bye = await opened.reply(SECOND_PROMPT, recordedIn(hi))
  await opened.reply('Now say thanks in three words.', recordedIn(bye))
  await opened.allClosed()

  const saved = [
    {type: 'session_meta', id: alpha.id},
    {type: 'turn', id: 'alpha-turn'},
  ]
    .map(line => `${JSON.stringify(line)}\n`)
    .join('')

  await opened.store.client.saveFiles(folderOf(alpha.id), [
    {path: rollout, base64: Buffer.from(saved).toString('base64')},
  ])

  const file = edited('cut.ndjson', text => {
    const lines = text.split('\n').filter(Boolean)

    const resumed = lines.findIndex(
      line =>
        line.startsWith('{"kind":"in"') &&
        line.includes('"method":"thread/resume"')
    )

    return [
      ...lines.slice(0, resumed),
      ...readOf(alpha.id, rollout).map(step => JSON.stringify(step)),
      ...lines.slice(resumed),
    ].join('\n')
  })

  const cutter = await setUp([file], {store: opened.store})

  await expect(
    cutter.driver.cutSession({
      session: {
        type: 'cut',
        sessionId: THANKED_THREAD_ID,
        messageId: HELLO_TURN,
        keepThrough: HELLO_TURN,
        dropFrom: promptRecordedIn(bye).messageId,
      },
      subagentIds: [alpha.id],
      vendorProgram: cutter.vendorProgram,
    })
  ).resolves.toBe(true)
  await cutter.allClosed()
  const [cut] = cutter.reports()

  expect(cut?.reads[0]).toBe(alpha.id)
  expect(cut?.reverted).toBe(GOODBYE_TURN)
  expect(
    fs.readFileSync(path.join(cutter.configDir, ...rollout.split('/')), 'utf8')
  ).toBe(saved)
})

it('cuts deleted Turns from the loaded thread on the next Prompt, before Codex starts its turn', async () => {
  const codex = await setUp(['reverted.ndjson'])
  const hi = await codex.reply(FIRST_PROMPT)
  await codex.reply(SECOND_PROMPT, recordedIn(hi))

  const next = await codex.reply(
    'What was the last thing I asked you? Just the words.',
    {
      ...recordedIn(hi),
      type: 'cut',
      keepThrough: HI_TURN,
      dropFrom: BYE_TURN,
    }
  )

  expect(droppedIn(next)).toBe(true)
  const [report] = codex.reports()

  expect(report?.contexts.at(-1)).toEqual([REWOUND_THREAD_ID, HI_TURN])
})

it('starts, resumes and forks every thread in the Tree’s folder with full access', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const resumed = await setUp(['resumed.ndjson'], {store: opened.store})
  await resumed.reply(THIRD_PROMPT, recordedIn(first))

  const forked = await setUp(['forked.ndjson'], {store: opened.store})
  await forked.reply(FORK_PROMPT, {...recordedIn(first), type: 'fork'})

  const fullAccess = {sandbox: 'danger-full-access', approvalPolicy: 'never'}

  expect(
    [opened, resumed, forked].map(codex => codex.reports()[0]?.threadAccess)
  ).toEqual([
    [{cwd: opened.workingCopy, ...fullAccess}],
    [{cwd: resumed.workingCopy, ...fullAccess}],
    [{cwd: forked.workingCopy, ...fullAccess}],
  ])
})

it('starts, resumes and forks every thread under Supervised in the Tree’s folder on a permission profile, with no sandbox setting on the thread or its turns, asking before anything that isn’t trusted; the profile denies the credentials, the app’s folders and every other Tree, and writes in the Tree’s folder and the package caches', async () => {
  const supervised = {
    permissionMode: 'supervised' as const,
    hiddenFolders: ['/app/providers', '/app/tree-stores'],
    treesFolder: '/app/trees',
    workingCopiesFolder: '/app/working-copies',
  }

  const skip = RECORDED_UNDER_FULL_ACCESS
  const opened = await setUp(['started.ndjson'], {skip})
  const first = await opened.reply(FIRST_PROMPT, null, supervised)
  await opened.reply(SECOND_PROMPT, recordedIn(first), supervised)
  await opened.allClosed()

  const resumed = await setUp(['resumed.ndjson'], {store: opened.store, skip})
  await resumed.reply(THIRD_PROMPT, recordedIn(first), supervised)

  const forked = await setUp(['forked.ndjson'], {store: opened.store, skip})

  await forked.reply(
    FORK_PROMPT,
    {...recordedIn(first), type: 'fork'},
    supervised
  )

  const home = os.homedir()

  for (const codex of [opened, resumed, forked]) {
    const [report] = codex.reports()

    expect(report?.threadAccess).toStrictEqual([
      {
        cwd: codex.workingCopy,
        approvalPolicy: 'untrusted',
        approvalsReviewer: 'user',
      },
    ])
    expect(report?.threadConfigs).toEqual([
      {
        ...DEFAULT_TOOLS_OFF,
        default_permissions: 'uz',
        permissions: {
          uz: {
            extends: ':workspace',
            filesystem: {
              [path.join(home, '.ssh')]: 'deny',
              [path.join(home, '.aws')]: 'deny',
              [path.join(home, '.config', 'gh')]: 'deny',
              [path.join(home, '.kube')]: 'deny',
              [path.join(home, '.gnupg')]: 'deny',
              [path.join(home, 'Library', 'Keychains')]: 'deny',
              '/app/providers': 'deny',
              '/app/tree-stores': 'deny',
              '/app/trees': 'deny',
              [codex.workingCopy]: 'write',
              [path.join(home, '.bun', 'install', 'cache')]: 'write',
              [path.join(home, '.npm')]: 'write',
              [path.join(home, 'Library', 'pnpm', 'store')]: 'write',
              [path.join(home, '.yarn', 'berry')]: 'write',
              [path.join(home, '.cargo', 'registry')]: 'write',
              [path.join(home, '.cargo', 'git')]: 'write',
              [path.join(home, 'Library', 'Caches')]: 'write',
            },
          },
        },
      },
    ])
  }

  expect(opened.reports()[0]?.turnAccess).toStrictEqual(
    [1, 2].map(() => ({
      cwd: opened.workingCopy,
      approvalPolicy: 'untrusted',
      approvalsReviewer: 'user',
    }))
  )
})

it('under Supervised, denies each other Tree’s folder, and its folder of attachments, rather than the folder of every Tree’s, and resumes the thread with a Tree made since its last Reply denied too', async () => {
  const trees = folder('uz-codex-trees-')
  const own = path.join(trees, 'own')
  const other = path.join(trees, 'other')
  const newer = path.join(trees, 'newer')
  fs.mkdirSync(own)
  fs.mkdirSync(other)

  const codex = await setUp(['compaction-settings.ndjson'], {
    workingCopy: own,
    skip: RECORDED_UNDER_FULL_ACCESS,
  })

  const attached = folder('uz-codex-attached-')
  const ownAttached = path.join(attached, 'own')
  const otherAttached = path.join(attached, 'other')
  const newerAttached = path.join(attached, 'newer')
  fs.mkdirSync(otherAttached)

  const supervised = {
    permissionMode: 'supervised' as const,
    treesFolder: trees,
    attachmentFolders: {own: ownAttached, all: attached},
  }

  const first = await codex.reply(
    'Reply with the single word TEAL.',
    null,
    supervised
  )

  const second = await codex.reply(
    'Reply with the single word OTTER.',
    recordedIn(first),
    supervised
  )

  fs.mkdirSync(newer)
  fs.mkdirSync(ownAttached)
  fs.mkdirSync(newerAttached)

  await codex.reply(
    'Reply with the single word HERON.',
    recordedIn(second),
    supervised
  )
  await codex.allClosed()
  const [report] = codex.reports()

  const Profile = z.object({
    permissions: z.object({
      uz: z.object({filesystem: z.record(z.string(), z.string())}),
    }),
  })

  expect(
    report?.threadConfigs.map(config =>
      Object.entries(Profile.parse(config).permissions.uz.filesystem).filter(
        ([entry]) => entry.startsWith(trees) || entry.startsWith(attached)
      )
    )
  ).toEqual([
    [
      [other, 'deny'],
      [otherAttached, 'deny'],
      [own, 'write'],
    ],
    [
      [newer, 'deny'],
      [other, 'deny'],
      [newerAttached, 'deny'],
      [otherAttached, 'deny'],
      [own, 'write'],
    ],
  ])
  expect(
    report?.methods.filter(method =>
      ['thread/start', 'thread/unsubscribe', 'thread/resume'].includes(method)
    )
  ).toEqual(['thread/start', 'thread/unsubscribe', 'thread/resume'])
})

it('where the Sandbox can’t run, starts an Auto-accept edits thread with full access that still asks before anything that isn’t trusted, on no permission profile, and a later turn under Full access stops asking, each Reply saying what its probe found under its mode', async () => {
  const off = {available: false, reason: 'blocked-by-apparmor'} as const

  const codex = await setUp(['started.ndjson'], {
    sandbox: off,
    skip: RECORDED_UNDER_FULL_ACCESS,
  })

  const probed: SandboxProbed[] = []
  codex.driver.onSandboxProbed(found => probed.push(found))

  const first = await codex.reply(FIRST_PROMPT, null, {
    permissionMode: 'auto-accept-edits',
  })

  await codex.reply(SECOND_PROMPT, recordedIn(first))
  const [report] = codex.reports()

  expect(probed).toEqual([
    {sandbox: off, replyMode: 'auto-accept-edits'},
    {sandbox: off, replyMode: 'full-access'},
  ])

  expect(report?.threadAccess).toEqual([
    {
      cwd: codex.workingCopy,
      sandbox: 'danger-full-access',
      approvalPolicy: 'untrusted',
      approvalsReviewer: 'user',
    },
  ])
  expect(report?.threadConfigs).toStrictEqual([DEFAULT_TOOLS_OFF])
  expect(report?.methods).not.toContain('thread/resume')
  expect(report?.turnAccess).toEqual([
    {
      cwd: codex.workingCopy,
      sandboxPolicy: {type: 'dangerFullAccess'},
      approvalPolicy: 'untrusted',
      approvalsReviewer: 'user',
    },
    {
      cwd: codex.workingCopy,
      sandboxPolicy: {type: 'dangerFullAccess'},
      approvalPolicy: 'never',
    },
  ])
})

const APPROVALS_THREAD_ID = APPROVALS.thread('thread/start').id

const ALLOWED_CHANGE = APPROVALS.approvalRequest(
  'item/fileChange/requestApproval'
).itemId

const {itemId: LISTING, command: LISTING_COMMAND} = APPROVALS.commandRequest()

function cardsIn(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'APPROVAL_REQUESTED' || event.type === 'APPROVAL_RESOLVED'
      ? [event]
      : []
  )
}

async function approvalReplies(
  codex: Awaited<ReturnType<typeof setUp>>,
  count: number,
  allowedUnder: PermissionMode = 'supervised'
) {
  const supervised = {permissionMode: 'supervised'} as const
  const ready = await codex.reply('Reply with the single word READY.')
  const replies = [ready]

  const steps = [
    async () =>
      codex.reply('allowed', recordedIn(ready), {permissionMode: allowedUnder}),
    async (before: Streamed[]) =>
      codex.reply('denied', recordedIn(before), {
        ...supervised,
        answer: 'deny',
      }),
    async (before: Streamed[]) =>
      codex.reply('stopped', recordedIn(before), {
        ...supervised,
        answer: 'stop',
      }),
    async (before: Streamed[]) =>
      codex.reply('first', recordedIn(before), {
        ...supervised,
        answer: 'always-allow',
      }),
    async (before: Streamed[]) =>
      codex.reply('second', recordedIn(before), supervised),
    async () =>
      codex.reply('third', null, {
        ...supervised,
        inTree: crypto.randomUUID(),
        grants: [{kind: 'edits-in-tree'}],
      }),
  ]

  for (const step of steps.slice(0, count - 1)) {
    replies.push(await step(replies.at(-1) ?? ready))
  }

  return replies
}

it('under Supervised, shows a card for a file write in the Tree’s folder at its tool call, before its result, and lets Codex write it once allowed; a command Codex parsed as a listing runs with no card', async () => {
  const codex = await setUp(['approvals.ndjson'])
  const [, allowed = []] = await approvalReplies(codex, 2)

  const card = allowed.find(event => event.type === 'APPROVAL_REQUESTED')

  expect(cardsIn(allowed)).toEqual([
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'APPROVAL_REQUESTED',
      approvalId: expect.any(String),
      toolCallId: ALLOWED_CHANGE,
      action: {
        kind: 'edit',
        // The recording was made on a Mac, so on Windows its path mixes separators.
        paths: [`${codex.workingCopy}/allowed.txt`],
        inTreeFiles: true,
      },
    },
    expect.objectContaining({
      type: 'APPROVAL_RESOLVED',
      approvalId: card?.approvalId,
      answer: 'allow-once',
    }),
  ])
  expect(
    allowed
      .filter(
        event =>
          event.type.startsWith('APPROVAL_') ||
          ('toolCallId' in event && event.toolCallId === ALLOWED_CHANGE)
      )
      .map(event => event.type)
  ).toEqual([
    'TOOL_CALL_START',
    'TOOL_CALL_ARGS',
    'APPROVAL_REQUESTED',
    'APPROVAL_RESOLVED',
    'TOOL_RESULT',
  ])
  expect(shown(allowed).content).toContainEqual(
    expect.objectContaining({toolCallId: LISTING, toolName: 'commandExecution'})
  )
  expect(allowed.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
    {id: 1, result: {decision: 'accept'}},
  ])
})

it('declines a file write the card denies, and the Reply goes on', async () => {
  const codex = await setUp(['approvals.ndjson'])
  const [, , denied = []] = await approvalReplies(codex, 3)

  expect(cardsIn(denied).map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
    'APPROVAL_RESOLVED',
  ])
  expect(denied.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.answers.at(-1)).toEqual({
    id: 2,
    result: {decision: 'decline'},
  })
})

it('drops the card of a Reply stopped while it waits, answering Codex nothing, and fails its edit, which never ran', async () => {
  const codex = await setUp(['approvals.ndjson'])
  const replies = await approvalReplies(codex, 4)
  const stopped = replies[3] ?? []
  const card = stopped.find(event => event.type === 'APPROVAL_REQUESTED')

  expect(cardsIn(stopped).map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
  ])
  expect(
    shown(stopped).content.flatMap(part =>
      part.type === 'tool-call' ? [part.result?.isError] : []
    )
  ).toEqual([true])
  expect(stopped.at(-1)).toMatchObject({status: 'stopped'})

  if (card) await codex.driver.answerApproval(card.approvalId, 'allow-once')

  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })
  await codex.allClosed()
  const [report] = codex.reports()

  expect(report?.answers.map(answer => answer.id)).toEqual([0, 1, 2])
  expect(report?.interrupts.map(({turnId}) => turnId)).toEqual([
    promptRecordedIn(stopped).messageId,
  ])
})

it('shows no card in a Tree once a write there was always allowed, nor in another Tree whose request carries the grant, and accepts both writes', async () => {
  const codex = await setUp(['approvals.ndjson'])
  const replies = await approvalReplies(codex, 7)
  const [first = [], second = [], third = []] = replies.slice(4)

  expect(cardsIn(first).at(-1)).toMatchObject({answer: 'always-allow'})
  expect(cardsIn(second)).toEqual([])
  expect(cardsIn(third)).toEqual([])
  expect(recordedIn(third).sessionId).not.toBe(APPROVALS_THREAD_ID)
  expect(codex.reports()[0]?.answers.slice(-3)).toEqual([
    {id: 4, result: {decision: 'accept'}},
    {id: 5, result: {decision: 'accept'}},
    {id: 6, result: {decision: 'accept'}},
  ])
})

function unparsedListing(command: string) {
  return edited('approvals.ndjson', text =>
    text
      .replaceAll(
        '{"type":"listFiles","command":"ls","path":null}',
        '{"type":"unknown","command":"ls"}'
      )
      .replaceAll(JSON.stringify(LISTING_COMMAND), JSON.stringify(command))
  )
}

it.each([
  [String.raw`/bin/bash -c 'cat notes.txt'\''s'`, "cat notes.txt's"],
  ['/bin/sh -c "echo \\"hi\\""', 'echo "hi"'],
  ['/bin/zsh -lc "echo $HOME"', '/bin/zsh -lc "echo $HOME"'],
  ['ls -la', 'ls -la'],
])(
  'shows the card of the command %j as %j, without the shell it runs in unless it’s some other shape',
  async (command, onCard) => {
    const codex = await setUp([unparsedListing(command)])
    const [, allowed = []] = await approvalReplies(codex, 2)

    expect(
      cardsIn(allowed).flatMap(event =>
        event.type === 'APPROVAL_REQUESTED' ? [event.action] : []
      )
    ).toEqual([
      expect.objectContaining({kind: 'edit'}),
      {kind: 'command', command: onCard},
    ])
  }
)

it('declines a command request that names no command, with no card', async () => {
  const codex = await setUp([
    edited('approvals.ndjson', text =>
      text
        .replaceAll(
          '{"type":"listFiles","command":"ls","path":null}',
          '{"type":"unknown","command":"ls"}'
        )
        .replace(
          `"environmentId":"local","command":${JSON.stringify(LISTING_COMMAND)},`,
          '"environmentId":"local","command":null,'
        )
    ),
  ])

  const [, allowed = []] = await approvalReplies(codex, 2)

  expect(
    cardsIn(allowed).flatMap(event =>
      event.type === 'APPROVAL_REQUESTED' ? [event.action.kind] : []
    )
  ).toEqual(['edit'])
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
    {id: 1, result: {decision: 'decline'}},
  ])
})

it('shows no card for a command Claude’s Always allow granted in the Tree, and accepts it', async () => {
  const codex = await setUp([unparsedListing('/bin/zsh -lc ls')])
  const ready = await codex.reply('Reply with the single word READY.')

  const allowed = await codex.reply('allowed', recordedIn(ready), {
    permissionMode: 'supervised',
    grants: [{kind: 'command', command: 'ls'}],
  })

  expect(
    cardsIn(allowed).flatMap(event =>
      event.type === 'APPROVAL_REQUESTED' ? [event.action.kind] : []
    )
  ).toEqual(['edit'])
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
    {id: 1, result: {decision: 'accept'}},
  ])
})

function withoutReload(name: string) {
  return edited(name, text => {
    const lines = text.split('\n')
    const from = lines.findIndex(line => line.includes('"thread/unsubscribe"'))

    const to = lines.findIndex(
      (line, at) => at > from && line.includes('"method":"turn/start"')
    )

    return [...lines.slice(0, from), ...lines.slice(to)].join('\n')
  })
}

it('refuses every approval request under full access, with no card', async () => {
  const codex = await setUp([withoutReload('approvals.ndjson')], {
    skip: skipping(
      'approvals.ndjson asked under Supervised: the test checks that the driver refuses the same requests under full access.',
      'approvalPolicy',
      'sandboxPolicy'
    ),
  })

  const [, allowed = []] = await approvalReplies(codex, 2, 'full-access')

  expect(cardsIn(allowed)).toEqual([])
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, error: expect.objectContaining({code: -32_601})},
    {id: 1, error: expect.objectContaining({code: -32_601})},
  ])
})

it('unsubscribes a loaded thread and resumes it on the permission profile for a Supervised Reply after one under full access, then with full access and no profile for a Reply back under it', async () => {
  const codex = await setUp(['approvals.ndjson'])
  const replies = await approvalReplies(codex, 7)

  await codex.reply('last', recordedIn(replies[5] ?? []))
  const [report] = codex.reports()
  const fullAccess = {sandbox: 'danger-full-access', approvalPolicy: 'never'}

  expect(
    report?.methods.filter(method =>
      ['thread/start', 'thread/unsubscribe', 'thread/resume'].includes(method)
    )
  ).toEqual([
    'thread/start',
    'thread/unsubscribe',
    'thread/resume',
    'thread/start',
    'thread/unsubscribe',
    'thread/resume',
  ])
  expect(report?.threadAccess).toStrictEqual([
    {cwd: codex.workingCopy, ...fullAccess},
    ...[1, 2].map(() => ({
      cwd: codex.workingCopy,
      approvalPolicy: 'untrusted',
      approvalsReviewer: 'user',
    })),
    {cwd: codex.workingCopy, ...fullAccess},
  ])
  expect(
    report?.threadConfigs.map(config => config?.default_permissions)
  ).toEqual([undefined, 'uz', 'uz', undefined])
  expect(report?.turnAccess.at(-1)).toEqual({
    cwd: codex.workingCopy,
    sandboxPolicy: {type: 'dangerFullAccess'},
    approvalPolicy: 'never',
  })
})

const [APPROVED_REVIEW, DECLINED_REVIEW] = AUTO_REVIEW.reviews()

function reviewsIn(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'REVIEW_STARTED' || event.type === 'REVIEW_FINISHED'
      ? [event]
      : []
  )
}

async function autoReplies(codex: Awaited<ReturnType<typeof setUp>>) {
  const auto = {permissionMode: 'auto'} as const
  const read = await codex.reply('read', null, auto)
  const approved = await codex.reply('approved', recordedIn(read), auto)
  const declined = await codex.reply('declined', recordedIn(approved), auto)

  const supervised = await codex.reply('asked', recordedIn(declined), {
    permissionMode: 'supervised',
  })

  return {read, approved, declined, supervised}
}

it('under Auto, shows the Reviewer approving a write outside the Tree’s folder at its tool call, before its result, with the Reviewer’s reason, and asks the app nothing', async () => {
  const codex = await setUp(['auto-review.ndjson'])
  const {approved} = await autoReplies(codex)
  const target = APPROVED_REVIEW?.targetItemId

  expect(reviewsIn(approved)).toEqual([
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_STARTED',
      reviewId: APPROVED_REVIEW?.reviewId,
      toolCallId: target,
      action: {
        kind: 'edit',
        paths: APPROVED_REVIEW?.action.files,
        inTreeFiles: false,
      },
    },
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_FINISHED',
      reviewId: APPROVED_REVIEW?.reviewId,
      decision: 'approved',
      reason: APPROVED_REVIEW?.review.rationale,
    },
  ])
  expect(
    approved
      .filter(
        event =>
          event.type.startsWith('REVIEW_') ||
          ('toolCallId' in event && event.toolCallId === target)
      )
      .map(event => event.type)
  ).toEqual([
    'TOOL_CALL_START',
    'TOOL_CALL_ARGS',
    'TOOL_CALL_NOT_VERSIONED',
    'REVIEW_STARTED',
    'REVIEW_FINISHED',
    'TOOL_RESULT',
  ])
  expect(cardsIn(approved)).toEqual([])
  expect(approved.at(-1)).toMatchObject({status: 'complete'})
})

it('under Auto, shows the Reviewer declining a command with its reason and the command as failed, and the Reply goes on', async () => {
  const codex = await setUp(['auto-review.ndjson'])
  const {declined} = await autoReplies(codex)
  const target = DECLINED_REVIEW?.targetItemId

  expect(reviewsIn(declined)).toEqual([
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_STARTED',
      reviewId: DECLINED_REVIEW?.reviewId,
      toolCallId: target,
      action: {kind: 'command', command: 'sh register.sh'},
    },
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_FINISHED',
      reviewId: DECLINED_REVIEW?.reviewId,
      decision: 'declined',
      reason: DECLINED_REVIEW?.review.rationale,
    },
  ])
  expect(
    toolCallsOf(declined).find(call => call.toolCallId === target)?.result
      ?.isError
  ).toBe(true)
  expect(cardsIn(declined)).toEqual([])
  expect(declined.at(-1)).toMatchObject({status: 'complete'})
})

it('under Auto, shows a review that timed out as unanswered, with no reason, and its write as failed, and the Reply goes on', async () => {
  const codex = await setUp(['auto-review-unanswered.ndjson'])

  const events = await codex.reply('unanswered', null, {
    permissionMode: 'auto',
  })

  const [review] = UNANSWERED.reviews()

  expect(reviewsIn(events).slice(0, 2)).toEqual([
    expect.objectContaining({
      type: 'REVIEW_STARTED',
      reviewId: review?.reviewId,
      toolCallId: review?.targetItemId,
    }),
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_FINISHED',
      reviewId: review?.reviewId,
      decision: 'unanswered',
      reason: null,
    },
  ])
  expect(
    toolCallsOf(events).find(call => call.toolCallId === review?.targetItemId)
      ?.result?.isError
  ).toBe(true)
  expect(cardsIn(events)).toEqual([])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Auto, shows a review that never answers before its turn ends as unanswered, with no reason', async () => {
  const codex = await setUp([
    edited('auto-review.ndjson', text =>
      text
        .split('\n')
        .filter(
          line =>
            !(
              line.includes(DECLINED_REVIEW?.reviewId ?? '') &&
              line.includes('autoApprovalReview/completed')
            )
        )
        .join('\n')
    ),
  ])

  const {declined} = await autoReplies(codex)

  expect(reviewsIn(declined)).toEqual([
    expect.objectContaining({type: 'REVIEW_STARTED'}),
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_FINISHED',
      reviewId: DECLINED_REVIEW?.reviewId,
      decision: 'unanswered',
      reason: null,
    },
  ])
})

it('under Auto, reviews no read and asks the app nothing, names the Reviewer on the thread and every turn, and back under Supervised on the same loaded thread, names the user and asks before a write', async () => {
  const codex = await setUp(['auto-review.ndjson'])
  const {read, supervised} = await autoReplies(codex)
  const [report] = codex.reports()

  expect(reviewsIn(read)).toEqual([])
  expect(cardsIn(read)).toEqual([])
  expect(toolCallsOf(read).map(call => call.toolName)).toEqual([
    'commandExecution',
  ])
  expect(reviewsIn(supervised)).toEqual([])
  expect(cardsIn(supervised).map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
    'APPROVAL_RESOLVED',
  ])
  expect(report?.answers).toEqual([{id: 0, result: {decision: 'accept'}}])
  expect(report?.threadAccess).toStrictEqual([
    {
      cwd: codex.workingCopy,
      approvalPolicy: 'on-request',
      approvalsReviewer: 'auto_review',
    },
  ])
  expect(
    report?.turnAccess.map(({approvalPolicy, approvalsReviewer}) => [
      approvalPolicy,
      approvalsReviewer,
    ])
  ).toEqual([
    ['on-request', 'auto_review'],
    ['on-request', 'auto_review'],
    ['on-request', 'auto_review'],
    ['untrusted', 'user'],
  ])
  expect(report?.methods).not.toContain('thread/resume')
})

const D_DRIVE_EMPTY =
  'Drive D: has nothing in it, so this command couldn’t run outside the Sandbox. Commands inside the Sandbox still work.'

function neverFinished(lines: string[], itemIds: string[]) {
  return lines.filter(
    line =>
      !line.includes('"method":"item/completed"') ||
      !itemIds.some(id => line.includes(`"id":"${id}"`))
  )
}

it('under Auto, with an empty drive, fails a command the Reviewer approved that Codex never finished in words naming the drive, and tells that', async () => {
  const target = DECLINED_REVIEW?.targetItemId ?? ''

  const recording = rearranged('auto-review.ndjson', lines =>
    neverFinished(lines, [target]).map(line =>
      line.includes('autoApprovalReview/completed') &&
      line.includes(`"targetItemId":"${target}"`)
        ? line.replace('"status":"denied"', '"status":"approved"')
        : line
    )
  )

  const codex = await setUp([recording], {
    sandbox: {available: true, emptyDrives: ['D:']},
  })

  const {declined} = await autoReplies(codex)

  expect(
    toolCallsOf(declined).find(call => call.toolCallId === target)?.result
  ).toEqual({content: D_DRIVE_EMPTY, isError: true})
  expect(
    declined.filter(event => event.type === 'OUTSIDE_SANDBOX_BLOCKED')
  ).toEqual([
    expect.objectContaining({provider: 'chatgpt', emptyDrives: ['D:']}),
  ])
})

const LEAVING = SANDBOX.commandRequest(1).parsed

async function sandboxSetUp({
  recording = 'sandbox.ndjson',
  sandbox,
}: {recording?: string; sandbox?: SandboxAvailability} = {}) {
  const {otherTrees, hiddenFolders: recordedHidden} = SANDBOX.sandboxFolders()
  const treesFolder = folder('uz-codex-trees-')
  const workingCopy = path.join(treesFolder, 'own')
  const hiddenFolders = recordedHidden.map(() => folder('uz-codex-hidden-'))

  for (const name of ['own', ...otherTrees]) {
    fs.mkdirSync(path.join(treesFolder, name))
  }

  const codex = await setUp([recording], {
    sandbox,
    workingCopy,
    standIns: [
      [treesFolder, TREES_FOLDER_STAND_IN],
      ...hiddenFolders.map((hidden, at): [string, string] => [
        hidden,
        recordedHidden[at] ?? '',
      ]),
    ],
  })

  return {...codex, folders: {treesFolder, hiddenFolders}}
}

async function sandboxReplies(
  codex: Awaited<ReturnType<typeof sandboxSetUp>>,
  count: number,
  asking: {answer?: ApprovalAnswer} = {}
) {
  const replies: Streamed[][] = []

  for (const prompt of ['inside', 'blocked', 'leaving', 'connecting']) {
    if (replies.length === count) break

    const before = replies.at(-1)

    replies.push(
      await codex.reply(prompt, before ? recordedIn(before) : null, {
        permissionMode: 'supervised',
        ...codex.folders,
        ...asking,
      })
    )
  }

  return replies
}

function actionsAsked(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'APPROVAL_REQUESTED' ? [event.action] : []
  )
}

function toolCallsOf(events: Streamed[]) {
  return shown(events).content.flatMap(part =>
    part.type === 'tool-call' ? [part] : []
  )
}

it('under Supervised, asks about a command at its tool call as one that stays inside the Sandbox, and shows what it printed once allowed', async () => {
  const codex = await sandboxSetUp()
  const [inside = []] = await sandboxReplies(codex, 1)
  const [ran] = toolCallsOf(inside)

  expect(cardsIn(inside)[0]).toMatchObject({
    type: 'APPROVAL_REQUESTED',
    toolCallId: ran?.toolCallId,
  })
  expect(actionsAsked(inside)).toEqual([
    {
      kind: 'command',
      command: expect.stringMatching(
        /^echo HERON > notes\.txt && .* && cat notes\.txt$/u
      ),
    },
  ])
  expect(ran?.result).toMatchObject({content: 'HERON\n', isError: false})
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
  ])
})

it('ends the tool call of an allowed command the Sandbox refused as failed once its turn completes, having answered Codex about it once', async () => {
  const codex = await sandboxSetUp()
  const [, blocked = []] = await sandboxReplies(codex, 2)

  expect(actionsAsked(blocked)).toEqual([{kind: 'command', command: LEAVING}])
  expect(toolCallsOf(blocked).map(call => call.result?.isError)).toEqual([true])
  expect(blocked.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
    {id: 1, result: {decision: 'accept'}},
  ])
})

it('asks about a command the Model wants to run outside the Sandbox on a card of that form, past an Always allow for the command inside it', async () => {
  const codex = await sandboxSetUp()

  const [, blocked = [], leaving = []] = await sandboxReplies(codex, 3, {
    answer: 'always-allow',
  })

  expect(cardsIn(blocked).at(-1)).toMatchObject({answer: 'always-allow'})
  expect(actionsAsked(leaving)).toEqual([
    {
      kind: 'command',
      command: LEAVING,
      outsideSandbox: true,
      credentialsDenied: true,
    },
  ])
  expect(toolCallsOf(leaving).map(call => call.result)).toEqual([
    {
      content: SANDBOX.commandOutput(SANDBOX.commandRequest(2).itemId) ?? '',
      isError: true,
    },
  ])
})

it('with an empty drive, fails a command let out of the Sandbox that Codex never finished in words naming the drive, and tells that', async () => {
  const codex = await sandboxSetUp({
    recording: rearranged('sandbox.ndjson', lines =>
      neverFinished(lines, [SANDBOX.commandRequest(2).itemId])
    ),
    sandbox: {available: true, emptyDrives: ['D:']},
  })

  const [, , leaving = []] = await sandboxReplies(codex, 3)

  expect(toolCallsOf(leaving).map(call => call.result)).toEqual([
    {content: D_DRIVE_EMPTY, isError: true},
  ])
  expect(
    leaving.filter(event => event.type === 'OUTSIDE_SANDBOX_BLOCKED')
  ).toEqual([
    expect.objectContaining({provider: 'chatgpt', emptyDrives: ['D:']}),
  ])
})

it('shows a connection the Sandbox blocked as a command that failed, after its card', async () => {
  const codex = await sandboxSetUp()
  const replies = await sandboxReplies(codex, 4)
  const connecting = replies[3] ?? []

  expect(actionsAsked(connecting)).toEqual([
    {
      kind: 'command',
      command: 'curl -sS -m 8 -o /dev/null https://example.com',
    },
  ])
  expect(toolCallsOf(connecting)[0]?.result).toMatchObject({
    content: expect.stringContaining('Could not resolve host: example.com'),
    isError: true,
  })
})

const OUTSIDE_EDIT = ACCEPTING.approvalRequest(
  'item/fileChange/requestApproval'
).itemId

const LEFT = ACCEPTING.commandRequest()

async function acceptingReplies(codex: Awaited<ReturnType<typeof setUp>>) {
  const replies: Streamed[][] = []

  for (const prompt of ['read', 'wrote', 'inside', 'outside', 'left']) {
    const before = replies.at(-1)

    replies.push(
      await codex.reply(prompt, before ? recordedIn(before) : null, {
        permissionMode: 'auto-accept-edits',
      })
    )
  }

  return replies
}

it('under Auto-accept edits, shows no card for a read, a write in the Tree’s folder or a command inside the Sandbox, with the user to answer Codex’s asking on the thread and every turn', async () => {
  const codex = await setUp(['auto-accept-edits.ndjson'])
  const [read = [], wrote = [], inside = []] = await acceptingReplies(codex)
  const [report] = codex.reports()

  expect([read, wrote, inside].map(cardsIn)).toEqual([[], [], []])
  expect(toolCallsOf(wrote).map(call => call.toolName)).toEqual(['fileChange'])
  expect(toolCallsOf(inside)[0]?.result).toMatchObject({isError: false})
  expect(report?.threadAccess).toStrictEqual([
    {
      cwd: codex.workingCopy,
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
    },
  ])
  expect(
    report?.turnAccess.map(({approvalPolicy, approvalsReviewer}) => [
      approvalPolicy,
      approvalsReviewer,
    ])
  ).toEqual(Array.from({length: 5}, () => ['on-request', 'user']))
})

function marksOf(events: Streamed[]) {
  return toolCallsOf(events).map(call => [
    call.toolName,
    call.notVersionedPaths,
  ])
}

it('marks not versioned only an edit outside the Tree’s files: not an edit inside them, nor a command that writes outside', async () => {
  const codex = await setUp(['auto-accept-edits.ndjson'])

  const [, wrote = [], , outside = [], left = []] =
    await acceptingReplies(codex)

  expect(marksOf(wrote)).toEqual([['fileChange', undefined]])
  expect(marksOf(outside)).toEqual([
    [
      'fileChange',
      [expect.stringMatching(/^\/Library\/Caches\/\S+-edited\.txt$/u)],
    ],
  ])
  expect(marksOf(left)).toEqual([['commandExecution', undefined]])
  expect(toolCallsOf(left)[0]?.args).toContain('/Library/Caches/')
})

it('under Auto-accept edits, asks before a write outside the Tree’s folder at its tool call, and before a command the Model asks to run outside the Sandbox on a card of that form', async () => {
  const codex = await setUp(['auto-accept-edits.ndjson'])
  const [, , , outside = [], left = []] = await acceptingReplies(codex)

  expect(cardsIn(outside)[0]).toMatchObject({
    type: 'APPROVAL_REQUESTED',
    toolCallId: OUTSIDE_EDIT,
    action: {
      kind: 'edit',
      paths: [expect.stringMatching(/^\/Library\/Caches\/\S+-edited\.txt$/u)],
      inTreeFiles: false,
    },
  })
  expect(actionsAsked(left)).toEqual([
    {
      kind: 'command',
      command: LEFT.parsed,
      outsideSandbox: true,
      credentialsDenied: true,
    },
  ])
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
    {id: 1, result: {decision: 'accept'}},
  ])
})

it('starts a Reply in a thread only once a cut of it has finished, in the Tree’s folder with full access', async () => {
  const opened = await setUp(['started.ndjson'])
  const first = await opened.reply(FIRST_PROMPT)
  await opened.reply(SECOND_PROMPT, recordedIn(first))
  await opened.allClosed()

  const cutFirst = edited('resumed.ndjson', text => {
    const lines = text.split('\n').filter(Boolean)

    const rescan = lines.findIndex(line =>
      line.includes('"method":"skills/extraRoots/set"')
    )

    const resume = lines.findIndex(line =>
      line.includes('"method":"thread/resume"')
    )

    const resumed = answerTo(lines, 'thread/resume')

    return [
      ...lines.slice(0, rescan),
      ...lines.slice(resume, resumed + 1),
      ...[
        ...revertTo(THREAD_ID, CUT_ROLLOUT),
        ...readOf(THREAD_ID, CUT_ROLLOUT),
      ].map(step => JSON.stringify(step)),
      ...lines.slice(rescan, resume),
      ...reloadOf(THREAD_ID, CUT_ROLLOUT).map(step => JSON.stringify(step)),
      ...lines.slice(resumed + 1),
    ].join('\n')
  })

  const codex = await setUp([cutFirst], {
    store: opened.store,
    skip: skipping(
      'The cut’s read-only load in the config folder takes the place of the resume resumed.ndjson holds, and the Reply’s own resume is written by hand with no settings.',
      'config',
      'sandbox',
      'approvalPolicy',
      'cwd'
    ),
  })

  const [cut, next] = await Promise.all([
    codex.cut(THREAD_ID, FIRST_TURN, SECOND_TURN),
    codex.reply(THIRD_PROMPT, recordedIn(first)),
  ])

  expect(cut).toBe(true)
  expect(next.at(-1)).toMatchObject({status: 'complete'})
  const [report] = codex.reports()

  expect(report?.contexts).toEqual([[THREAD_ID, FIRST_TURN]])
  expect(report?.threadConfigs).toEqual([{}, DEFAULT_TOOLS_OFF])
  expect(report?.turnAccess).toEqual([
    {
      cwd: codex.workingCopy,
      sandboxPolicy: {type: 'dangerFullAccess'},
      approvalPolicy: 'never',
    },
  ])
})

it('fails a cut when Codex can’t start', async () => {
  const codex = await setUp([])

  await expect(
    codex.driver.cutSession({
      session: {
        type: 'cut',
        sessionId: THREAD_ID,
        messageId: FIRST_TURN,
        keepThrough: FIRST_TURN,
        dropFrom: SECOND_TURN,
      },
      subagentIds: [],
      vendorProgram: {program: null, configDir: codex.configDir},
    })
  ).rejects.toThrow('The manifest names no Codex program.')
})

it('opens a thread on the Prompt’s Model, switches it to the Model each later Prompt asks for, and records each Reply on it', async () => {
  const codex = await setUp(['started.ndjson'])

  const first = await codex.reply(FIRST_PROMPT)

  const second = await codex.reply(SECOND_PROMPT, recordedIn(first), {
    model: 'gpt-6-luna',
  })

  expect(first).toContainEqual(
    expect.objectContaining({type: 'REPLY_RECORDED', model: MODEL})
  )
  expect(second).toContainEqual(
    expect.objectContaining({type: 'REPLY_RECORDED', model: 'gpt-6-luna'})
  )
  const [report] = codex.reports()

  expect(report?.threadModels).toEqual([MODEL])
  expect(report?.turnModels).toEqual([MODEL, 'gpt-6-luna'])
})

function modelEntry(slug: string, displayName: string, isDefault = false) {
  return {
    id: slug,
    model: slug,
    upgrade: null,
    displayName,
    description: '',
    hidden: false,
    isDefault,
  }
}

function modelListSteps(firstId: number) {
  return [
    {kind: 'in', message: {id: firstId, method: 'model/list', params: {}}},
    {
      kind: 'out',
      message: {
        id: firstId,
        result: {
          data: [
            modelEntry('gpt-6.1-sol', 'GPT-6.1-Sol', true),
            modelEntry('gpt-6-luna', 'GPT-6-Luna'),
          ],
          nextCursor: 'page-2',
        },
      },
    },
    {kind: 'in', message: {id: firstId + 1, method: 'model/list', params: {}}},
    {
      kind: 'out',
      message: {
        id: firstId + 1,
        result: {data: [modelEntry('gpt-5.5', 'GPT-5.5')], nextCursor: null},
      },
    },
  ]
}

const LISTED = [
  {
    id: 'gpt-6.1-sol',
    name: 'GPT-6.1-Sol',
    isDefault: true,
    resolvesTo: null,
    needsAppUpdate: false,
  },
  {
    id: 'gpt-6-luna',
    name: 'GPT-6-Luna',
    isDefault: false,
    resolvesTo: null,
    needsAppUpdate: false,
  },
  {
    id: 'gpt-5.5',
    name: 'GPT-5.5',
    isDefault: false,
    resolvesTo: null,
    needsAppUpdate: false,
  },
]

it('lists the Models page by page on a new app-server, which closes when idle, and on the app-server a Reply already started', async () => {
  const listing = withSteps(
    'started.ndjson',
    {method: 'initialize'},
    [
      {kind: 'in', message: {method: 'initialized'}},
      ...modelListSteps(2),
      ...modelListSteps(4),
    ],
    {rest: false}
  )

  const codex = await setUp([
    listing,
    withSteps('started.ndjson', {method: 'thread/read'}, modelListSteps(10), {
      rest: false,
    }),
  ])

  await expect(codex.driver.listModels(codex.vendorProgram)).resolves.toEqual(
    LISTED
  )
  expect(codex.reports()[0]?.modelLists).toEqual([
    {cursor: null},
    {cursor: 'page-2'},
  ])

  await codex.driver.listModels(codex.vendorProgram)

  expect(codex.reports()).toHaveLength(1)

  await codex.allClosed()

  expect(codex.reports()[0]?.ended).toBe('input-closed')

  await codex.reply(FIRST_PROMPT)

  await expect(codex.driver.listModels(codex.vendorProgram)).resolves.toEqual(
    LISTED
  )
  expect(codex.reports()).toHaveLength(2)
})

const HANDED_OVER: Thread = [
  {
    prompt: 'Name a color.',
    attachments: [],
    reply: [{type: 'text', text: 'Teal.'}],
    subagents: [],
    label: '[Reply written by Haiku 5.5]',
  },
  {
    prompt: 'And an animal?',
    attachments: [],
    reply: [
      {
        type: 'tool-call',
        toolCallId: 'toolu_1',
        toolName: 'WebSearch',
        args: '{"query":"animals"}',
        result: {content: 'Otters are animals.', isError: false},
      },
      {type: 'text', text: 'Otter.'},
    ],
    subagents: [],
    label: '[Reply written by Haiku 5.5]',
  },
  {
    prompt: 'Still there?',
    attachments: [],
    userEdit: [{path: 'notes.md', change: 'edited'}],
    reply: [],
    subagents: [],
    label: null,
  },
]

function injecting() {
  return edited('started.ndjson', text => {
    const lines = text.split('\n')

    const started = answerTo(lines, 'thread/start')

    return [
      ...lines.slice(0, started + 1),
      JSON.stringify({
        kind: 'in',
        message: {id: 90, method: 'thread/inject_items', params: {}},
      }),
      JSON.stringify({kind: 'out', message: {id: 90, result: {}}}),
      ...lines.slice(started + 1),
    ].join('\n')
  })
}

function injectRefused() {
  return edited('started.ndjson', text => {
    const lines = text.split('\n')

    const asked = lines.findIndex(line =>
      line.includes('"method":"thread/start"')
    )

    const answered = answerTo(lines, 'thread/start')

    return [
      ...lines.slice(0, answered + 1),
      JSON.stringify({
        kind: 'in',
        message: {id: 90, method: 'thread/inject_items', params: {}},
      }),
      JSON.stringify({
        kind: 'out',
        message: {id: 90, error: {code: -32600, message: 'invalid item'}},
      }),
      ...lines.slice(asked),
    ].join('\n')
  })
}

it('takes over a Thread Claude wrote: a new thread holding each Turn as a message, then the Prompt as written', async () => {
  const codex = await setUp([injecting()])

  const events = await codex.reply(FIRST_PROMPT, null, {thread: HANDED_OVER})

  expect(textOf(events)).toBe(STARTED.turn(0).text)
  expect(recordedIn(events)).toEqual({
    sessionId: THREAD_ID,
    messageId: FIRST_TURN,
  })

  const [run] = codex.reports()

  expect(run?.methods).not.toContain('thread/resume')
  expect(run?.prompts).toEqual([FIRST_PROMPT])
  expect(events.filter(event => event.type === 'SESSION_REBUILT')).toHaveLength(
    1
  )
  expect(run?.injected).toEqual([
    {
      type: 'message',
      role: 'user',
      content: [{type: 'input_text', text: 'Name a color.'}],
    },
    {
      type: 'message',
      role: 'assistant',
      content: [
        {type: 'output_text', text: '[Reply written by Haiku 5.5]\n\nTeal.'},
      ],
    },
    {
      type: 'message',
      role: 'user',
      content: [{type: 'input_text', text: 'And an animal?'}],
    },
    {
      type: 'message',
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          text: '[Reply written by Haiku 5.5]\n\n[Tool call: WebSearch]\n{"query":"animals"}\n[Tool result]\nOtters are animals.\n\nOtter.',
        },
      ],
    },
    {
      type: 'message',
      role: 'user',
      content: [
        {
          type: 'input_text',
          text: '[Since your last reply, the user changed these files in your working folder: notes.md (edited). Read a file again before you change it.]\nStill there?',
        },
      ],
    },
  ])

  await codex.allClosed()
})

it('keeps the line that explains the labels when a rebuilt thread resumes in a new codex', async () => {
  const opened = await setUp([injecting()])
  const first = await opened.reply(FIRST_PROMPT, null, {thread: HANDED_OVER})
  await opened.allClosed()

  const thread: Thread = [
    ...HANDED_OVER,
    {
      prompt: FIRST_PROMPT,
      attachments: [],
      reply: [{type: 'text', text: STARTED.turn(0).text}],
      subagents: [],
      label: null,
    },
  ]

  const codex = await setUp(['resumed.ndjson'], {store: opened.store})
  const events = await codex.reply(THIRD_PROMPT, recordedIn(first), {thread})

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  const [rebuilt] = opened.reports()
  const [resumed] = codex.reports()

  expect(rebuilt?.threadInstructions).toEqual([
    explainingLabels(SYSTEM_PROMPT, HANDED_OVER),
  ])
  expect(resumed?.methods).toContain('thread/resume')
  expect(resumed?.threadInstructions).toEqual([
    explainingLabels(SYSTEM_PROMPT, thread),
  ])

  await codex.allClosed()
})

it('injects nothing for a Tree’s first Prompt', async () => {
  const codex = await setUp(['started.ndjson'])

  const events = await codex.reply(FIRST_PROMPT)

  expect(codex.reports()[0]?.methods).not.toContain('thread/inject_items')
  expect(events.some(event => event.type === 'SESSION_REBUILT')).toBe(false)

  await codex.allClosed()
})

it('replays the Thread as text in a new thread, before the Prompt, when Codex refuses the items', async () => {
  const codex = await setUp([injectRefused()])

  const events = await codex.reply(FIRST_PROMPT, null, {thread: HANDED_OVER})

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  const [run] = codex.reports()
  const [prompt] = run?.prompts ?? []

  expect(run?.methods.filter(method => method === 'thread/start')).toHaveLength(
    2
  )
  expect(prompt).toContain(
    '<reply>\n[Reply written by Haiku 5.5]\n\nTeal.\n</reply>'
  )
  expect(prompt?.endsWith(`</thread>\n\n${FIRST_PROMPT}`)).toBe(true)

  await codex.allClosed()
})

it('rebuilds a thread the app has no copy of from the Thread', async () => {
  const codex = await setUp([injecting()], {
    keepRunningOnRefusal: true,
  })

  const events = await codex.reply(
    FIRST_PROMPT,
    {sessionId: crypto.randomUUID(), messageId: crypto.randomUUID()},
    {thread: HANDED_OVER}
  )

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(recordedIn(events).sessionId).toBe(THREAD_ID)

  const [run] = codex.reports()

  expect(
    run?.methods.filter(method => method.startsWith('thread/')).slice(0, 3)
  ).toEqual(['thread/resume', 'thread/start', 'thread/inject_items'])
  expect(run?.injected).toHaveLength(5)
  expect(run?.prompts).toEqual([FIRST_PROMPT])
  expect(events.filter(event => event.type === 'SESSION_REBUILT')).toHaveLength(
    1
  )

  await codex.allClosed()
})

it('starts a new thread from the Thread under a changed System prompt, which a resumed thread would ignore', async () => {
  const codex = await setUp([injecting()])

  const events = await codex.reply(
    FIRST_PROMPT,
    {sessionId: THREAD_ID, messageId: FIRST_TURN},
    {thread: HANDED_OVER, systemPromptChanged: true}
  )

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  const [run] = codex.reports()

  expect(run?.methods).not.toContain('thread/resume')
  expect(
    run?.methods.filter(method => method.startsWith('thread/')).slice(0, 2)
  ).toEqual(['thread/start', 'thread/inject_items'])
  expect(run?.threadInstructions).toEqual([
    explainingLabels(SYSTEM_PROMPT, HANDED_OVER),
  ])
  expect(run?.injected).toHaveLength(5)
  expect(events.filter(event => event.type === 'SESSION_REBUILT')).toHaveLength(
    1
  )

  await codex.allClosed()
})

const CHART_URL = `data:image/png;base64,${PNG_BASE64}`
const PHOTO_URL = `data:image/jpeg;base64,${SHRUNK_BASE64}`

it('sends each attachment’s path line before the Prompt’s text, in the order attached, and right after its own line each file main marked inline: a text file under its name and an image, from its inline copy, as a data URL; a PDF goes by its line alone', async () => {
  const codex = await setUp(['started.ndjson'])

  const {notes, chart, report, photo, archive, project} = attachedFiles(
    folder('uz-attachments-')
  )

  const events = await codex.reply(FIRST_PROMPT, null, {
    attachments: [notes, chart, byPathOnly(report), photo, archive, project],
  })

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.inputs).toEqual([
    [
      {
        type: 'text',
        text: [
          `[Attached file "notes.txt" is saved at: ${notes.path}]`,
          '<file name="notes.txt">\nBuy milk.\n</file>',
          `[Attached file "chart.png" is saved at: ${chart.path}]`,
        ].join('\n'),
        text_elements: [],
      },
      {type: 'image', url: CHART_URL},
      {
        type: 'text',
        text: [
          `[Attached file "report.pdf" is saved at: ${report.path}]`,
          `[Attached file "photo.jpg" is saved at: ${photo.path}]`,
        ].join('\n'),
        text_elements: [],
      },
      {type: 'image', url: PHOTO_URL},
      {
        type: 'text',
        text: [
          `[Attached file "archive.zip" is saved at: ${archive.path}]`,
          `[Attached folder "project" is at: ${project.path}]`,
          FIRST_PROMPT,
        ].join('\n'),
        text_elements: [],
      },
    ],
  ])

  await codex.allClosed()
})

it('hands a Thread over with each earlier Prompt’s path lines in its own user message, an image as input_image and a text file under its name after their lines, and only the line of a PDF', async () => {
  const {chart, report, notes} = attachedFiles(folder('uz-attachments-'))

  const thread: Thread = [
    {
      prompt: 'Sum these up.',
      attachments: [byPathOnly(report), chart, notes],
      reply: [{type: 'text', text: 'Sales rose.'}],
      subagents: [],
      label: '[Reply written by Haiku 5.5]',
    },
  ]

  const codex = await setUp([injecting()])
  const events = await codex.reply(FIRST_PROMPT, null, {thread})

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.injected[0]).toEqual({
    type: 'message',
    role: 'user',
    content: [
      {
        type: 'input_text',
        text: [
          `[Attached file "report.pdf" is saved at: ${report.path}]`,
          `[Attached file "chart.png" is saved at: ${chart.path}]`,
        ].join('\n'),
      },
      {type: 'input_image', image_url: CHART_URL},
      {
        type: 'input_text',
        text: [
          `[Attached file "notes.txt" is saved at: ${notes.path}]`,
          '<file name="notes.txt">\nBuy milk.\n</file>',
          'Sum these up.',
        ].join('\n'),
      },
    ],
  })
  expect(codex.reports()[0]?.inputs).toEqual([
    [{type: 'text', text: FIRST_PROMPT, text_elements: []}],
  ])

  await codex.allClosed()
})

it('rebuilds a thread when earlier files can no longer be read: each gets a line saying so in place of its path, inline or by path only, and an image whose shrunk copy is gone goes by its path only', async () => {
  const {notes, chart, archive, photo} = attachedFiles(
    folder('uz-attachments-')
  )

  fs.rmSync(notes.path)
  fs.rmSync(chart.path)
  fs.rmSync(archive.path)
  fs.rmSync(photo.inline.path)

  const thread: Thread = [
    {
      prompt: 'Sum these up.',
      attachments: [notes, chart, archive, photo],
      reply: [{type: 'text', text: 'Sales rose.'}],
      subagents: [],
      label: null,
    },
  ]

  const codex = await setUp([injecting()])
  const events = await codex.reply(FIRST_PROMPT, null, {thread})

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.injected[0]).toEqual({
    type: 'message',
    role: 'user',
    content: [
      {
        type: 'input_text',
        text: [
          '[Attached file "notes.txt" can no longer be read]',
          '[Attached file "chart.png" can no longer be read]',
          '[Attached file "archive.zip" can no longer be read]',
          `[Attached file "photo.jpg" is saved at: ${photo.path}]`,
          'Sum these up.',
        ].join('\n'),
      },
    ],
  })

  await codex.allClosed()
})

it('replays an earlier Prompt’s path line and image inside its <prompt> in the text replay when Codex refuses the items, and the Prompt’s own after the Thread', async () => {
  const codex = await setUp([injectRefused()])
  const {chart, notes} = attachedFiles(folder('uz-attachments-'))

  const thread: Thread = [
    {
      prompt: 'What is this?',
      attachments: [chart],
      reply: [{type: 'text', text: 'A chart.'}],
      subagents: [],
      label: null,
    },
  ]

  const events = await codex.reply(FIRST_PROMPT, null, {
    thread,
    attachments: [notes],
  })

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  const [input] = codex.reports()[0]?.inputs ?? []

  expect(input).toEqual([
    {
      type: 'text',
      text: expect.stringContaining(
        `\n<thread>\n<prompt>\n[Attached file "chart.png" is saved at: ${chart.path}]`
      ),
      text_elements: [],
    },
    {type: 'image', url: CHART_URL},
    {
      type: 'text',
      text: [
        'What is this?',
        '</prompt>',
        '<reply>\nA chart.\n</reply>',
        '</thread>',
        '',
        `[Attached file "notes.txt" is saved at: ${notes.path}]`,
        '<file name="notes.txt">\nBuy milk.\n</file>',
        FIRST_PROMPT,
      ].join('\n'),
      text_elements: [],
    },
  ])

  await codex.allClosed()
})

it('fails the Reply, starting no codex, when a file marked inline can’t be read', async () => {
  const codex = await setUp(['started.ndjson'])
  const {gone} = attachedFiles(folder('uz-attachments-'))

  const events = await codex.reply(FIRST_PROMPT, null, {attachments: [gone]})

  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {
      message: expect.stringMatching(
        /^Couldn’t read the attached file “gone\.txt”/u
      ),
    },
  })
  expect(codex.reports()).toEqual([])
})

const MCP_TOOLS = readRecording('mcp-tools.ndjson')
const [PEEKED, POKED, DENIED] = MCP_TOOLS.mcpToolCalls()
const MCP = `mcp__${FAKE_MCP_SERVER_ID}__`

async function mcpSetUp(options: FakeCodexOptions = {}) {
  const server = fakeMcpServer(path.join(folder('uz-mcp-'), 'calls'))

  const codex = await setUp(['mcp-tools.ndjson'], {
    standIns: mcpStandIns(server),
    ...options,
  })

  const statuses: HostMcpServerStatus[] = []
  codex.driver.onMcpServerStatus(status => statuses.push(status))

  return {...codex, server, statuses}
}

async function mcpReplies(
  codex: Awaited<ReturnType<typeof mcpSetUp>>,
  count: number,
  mcpServers: McpServerConfig[] = [codex.server]
) {
  const supervised = {permissionMode: 'supervised', mcpServers} as const
  const replies = [await codex.reply('peek, then poke', null, supervised)]

  const steps = [
    async (before: Streamed[]) =>
      codex.reply('poke', recordedIn(before), {...supervised, answer: 'deny'}),
    async (before: Streamed[]) =>
      codex.reply('poke', recordedIn(before), {
        ...supervised,
        answer: 'always-allow',
      }),
    async (before: Streamed[]) =>
      codex.reply('poke', recordedIn(before), supervised),
    async (before: Streamed[]) =>
      codex.reply('peek', recordedIn(before), {...supervised, mcpServers: []}),
  ]

  for (const step of steps.slice(0, count - 1)) {
    replies.push(await step(replies.at(-1) ?? []))
  }

  return replies
}

it('under Supervised, runs an MCP tool its server marks read-only with no card, and asks before one that writes at its tool call, showing each under Claude’s name with what it returned, and reports the server starting, then connected', async () => {
  const codex = await mcpSetUp()
  const [both = []] = await mcpReplies(codex, 1)
  const card = both.find(event => event.type === 'APPROVAL_REQUESTED')

  expect(cardsIn(both)).toEqual([
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'APPROVAL_REQUESTED',
      approvalId: expect.any(String),
      toolCallId: POKED?.id,
      action: {kind: 'mcp-tool', server: FAKE_MCP_SERVER_ID, tool: 'poke'},
    },
    expect.objectContaining({
      type: 'APPROVAL_RESOLVED',
      approvalId: card?.approvalId,
      answer: 'allow-once',
    }),
  ])
  expect(toolCallsOf(both)).toEqual([
    {
      type: 'tool-call',
      toolCallId: PEEKED?.id,
      toolName: `${MCP}peek`,
      args: '{}',
      result: {content: PEEK_WORD, isError: false},
    },
    {
      type: 'tool-call',
      toolCallId: POKED?.id,
      toolName: `${MCP}poke`,
      args: '{}',
      result: {content: POKE_WORD, isError: false},
    },
  ])
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {action: 'accept', content: null, _meta: null}},
  ])
  // Codex says ready again later, in this Reply or the next one.
  expect(
    codex.statuses.filter(
      (status, index) => status.status !== codex.statuses[index - 1]?.status
    )
  ).toEqual(
    ['pending', 'connected'].map(status => ({
      type: 'MCP_SERVER_STATUS',
      serverId: FAKE_MCP_SERVER_ID,
      status,
    }))
  )
})

it('declines an MCP tool the card denies, shows its call failed in Codex’s words, and the Reply goes on', async () => {
  const codex = await mcpSetUp()
  const [, denied = []] = await mcpReplies(codex, 2)

  expect(cardsIn(denied).map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
    'APPROVAL_RESOLVED',
  ])
  expect(toolCallsOf(denied).map(call => call.result)).toEqual([
    {content: DENIED?.error?.message, isError: true},
  ])
  expect(denied.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.answers.at(-1)).toEqual({
    id: 1,
    result: {action: 'decline', content: null, _meta: null},
  })
})

it('shows no card for an MCP tool once it was always allowed in the Tree, and accepts it', async () => {
  const codex = await mcpSetUp()
  const [, , always = [], granted = []] = await mcpReplies(codex, 4)

  expect(cardsIn(always).at(-1)).toMatchObject({answer: 'always-allow'})
  expect(cardsIn(granted)).toEqual([])
  expect(codex.reports()[0]?.answers.slice(-2)).toEqual([
    {id: 2, result: {action: 'accept', content: null, _meta: null}},
    {id: 3, result: {action: 'accept', content: null, _meta: null}},
  ])
})

function mcpConfigsIn(
  config:
    z.infer<typeof FakeCodexRunSchema>['threadConfigs'][number] | undefined
) {
  return Object.entries(config ?? {}).filter(([key]) =>
    key.startsWith('mcp_servers')
  )
}

it('passes each MCP server under its id to the thread, asking before any tool not marked read-only, and unsubscribes and resumes a loaded thread without one the Tree turned off', async () => {
  const codex = await mcpSetUp()
  await mcpReplies(codex, 5)
  await codex.allClosed()
  const [report] = codex.reports()
  const {transport} = codex.server

  expect(report?.threadConfigs.map(mcpConfigsIn)).toEqual([
    [
      [
        `mcp_servers.${FAKE_MCP_SERVER_ID}`,
        {...transport, type: undefined, default_tools_approval_mode: 'writes'},
      ],
    ],
    [],
  ])
  expect(
    report?.methods.filter(method => method.startsWith('thread/'))
  ).toEqual([
    'thread/start',
    'thread/read',
    'thread/read',
    'thread/read',
    'thread/read',
    'thread/unsubscribe',
    'thread/resume',
    'thread/read',
  ])
})

it('passes an HTTP MCP server its URL and headers, asking before any tool not marked read-only, and no SSE server, which Codex can’t take', async () => {
  const codex = await mcpSetUp({
    skip: skipping(
      'mcp-tools.ndjson passed only the stdio server: the test checks the config the driver sends for the other kinds.',
      'config'
    ),
  })

  await mcpReplies(codex, 1, [
    {
      id: 'remote',
      transport: {
        type: 'http',
        url: 'https://mcp.example.com/mcp',
        headers: {Authorization: 'Bearer token'},
      },
    },
    {
      id: 'streamed',
      transport: {type: 'sse', url: 'https://sse.example.com/sse', headers: {}},
    },
  ])
  await codex.allClosed()

  expect(mcpConfigsIn(codex.reports()[0]?.threadConfigs[0])).toEqual([
    [
      'mcp_servers.remote',
      {
        url: 'https://mcp.example.com/mcp',
        http_headers: {Authorization: 'Bearer token'},
        default_tools_approval_mode: 'writes',
      },
    ],
  ])
})

const SUBAGENTS = readRecording('subagents.ndjson')
const STOPPED_SUBAGENTS = readRecording('subagents-stopped.ndjson')
const SUBAGENT_SAVED = readRecording('subagent-saved.ndjson')
const CHEAPEST_MODEL = 'gpt-6-luna'

const SUBAGENTS_PROMPT =
  'Start two subagents in parallel, named alpha and beta, each on the model gpt-6-luna with reasoning effort low. alpha runs exactly the shell command `touch alpha.txt` and beta runs exactly `touch beta.txt`, once each, without asking for escalated permissions, then replies with one short line saying whether it worked. Wait for both, then reply with their two lines.'

const STOPPED_SUBAGENTS_PROMPT =
  'Start two subagents in parallel, named one and two, each on the model gpt-6-luna with reasoning effort low. Each runs exactly the shell command `sleep 20 && echo done` once and replies with what it printed. Wait for both, then reply with their two outputs.'

const SUBAGENT_PROMPT =
  'Start one subagent named alpha, on the model gpt-6-luna with reasoning effort low, that replies with exactly the word HERON. Wait for it, then reply with its answer.'

const FOLLOW_UP_PROMPT =
  'Send alpha a follow-up, without starting a new subagent: it replies with exactly the word EGRET. Wait for it, then reply with its answer.'

const RecordedLine = z.looseObject({
  kind: z.string(),
  message: z
    .looseObject({
      id: z.number().optional(),
      method: z.string().optional(),
      params: z
        .looseObject({
          threadId: z.string().optional(),
          item: z
            .looseObject({type: z.string(), phase: z.string().nullish()})
            .optional(),
        })
        .optional(),
    })
    .optional(),
})

type RecordedLine = z.infer<typeof RecordedLine>

function rearranged(
  name: string,
  edit: (lines: string[], parsed: RecordedLine[]) => string[]
) {
  const lines = fs
    .readFileSync(path.join(RECORDINGS, name), 'utf8')
    .split('\n')
    .filter(Boolean)

  const file = path.join(folder('uz-recording-'), name)

  fs.writeFileSync(
    file,
    `${edit(
      lines,
      lines.map(line => RecordedLine.parse(JSON.parse(line)))
    ).join('\n')}\n`
  )

  return file
}

function lineOf(
  parsed: RecordedLine[],
  method: string,
  threadId: string,
  itemType?: string
) {
  const at = parsed.findLastIndex(
    line =>
      line.message?.method === method &&
      line.message.params?.threadId === threadId &&
      (itemType === undefined || line.message.params.item?.type === itemType)
  )

  if (at === -1)
    throw new Error(`The recording has no ${method} on ${threadId}`)

  return at
}

const LineMessage = z.looseObject({
  message: z.looseObject({
    params: z.looseObject({
      item: z.looseObject({}).optional(),
      turn: z.looseObject({}).optional(),
    }),
  }),
})

type LineParams = z.infer<typeof LineMessage>['message']['params']

function withParams(
  line: string | undefined,
  change: (params: LineParams) => LineParams
) {
  const parsed = LineMessage.parse(JSON.parse(line ?? '{}'))

  return JSON.stringify({
    ...parsed,
    message: {...parsed.message, params: change(parsed.message.params)},
  })
}

function asFollowUp(params: LineParams) {
  return {...params, turn: {...params.turn, id: 'follow-up'}}
}

function finishedIn(events: Streamed[]) {
  return events
    .flatMap(event =>
      event.type === 'SUBAGENT_FINISHED'
        ? [`${event.subagentId} ${event.status}`]
        : []
    )
    .toSorted((a, b) => a.localeCompare(b))
}

function subagentsRunningIn(events: Streamed[]) {
  return new Set(
    events.flatMap(event =>
      event.type === 'TOOL_CALL_START' && event.subagentId
        ? [event.subagentId]
        : []
    )
  ).size
}

it('under Supervised, shows each Subagent the Reply starts with its Model, tokens, steps and final answer, asks before its command on a card naming it, and keeps its steps out of the Reply’s own', async () => {
  const codex = await setUp(['subagents.ndjson'])

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  const recorded = SUBAGENTS.subagents()
  const steps = events.filter(isReplyEvent).reduce(foldSubagentSteps, {})

  expect(recorded.length).toBe(2)
  expect(shown(events).subagents).toEqual(
    recorded.map(subagent => ({
      id: subagent.id,
      parentId: null,
      toolCallId: null,
      task: null,
      model: subagent.model,
      status: 'complete',
      tokens: subagent.tokens,
      result: subagent.result,
    }))
  )
  expect(
    cardsIn(events).filter(event => event.type === 'APPROVAL_REQUESTED')
  ).toEqual(
    recorded.map(subagent =>
      expect.objectContaining({
        subagentId: subagent.id,
        toolCallId: subagent.commands[0],
      })
    )
  )

  for (const subagent of recorded) {
    expect(steps[subagent.id]).toContainEqual(
      expect.objectContaining({
        type: 'tool-call',
        toolCallId: subagent.commands[0],
        result: expect.objectContaining({isError: false}),
      })
    )
    expect(steps[subagent.id]?.at(-1)).toEqual({
      type: 'text',
      text: subagent.result,
    })
  }

  expect(shown(events).content).toEqual([
    {type: 'text', text: SUBAGENTS.turn(0).text},
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(codex.reports()[0]?.answers).toEqual([
    {id: 0, result: {decision: 'accept'}},
    {id: 1, result: {decision: 'accept'}},
  ])
})

it('with an empty drive, fails each Subagent’s command let out of the Sandbox that Codex never finished in words naming the drive', async () => {
  const commands = SUBAGENTS.subagents().flatMap(subagent => subagent.commands)

  const file = rearranged('subagents.ndjson', lines =>
    neverFinished(lines, commands).map(line =>
      line.includes('"method":"item/commandExecution/requestApproval"')
        ? line.replace('"params":{', '"params":{"reason":"Run it outside.",')
        : line
    )
  )

  const codex = await setUp([file], {
    sandbox: {available: true, emptyDrives: ['D:']},
  })

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  expect(
    events.flatMap(event =>
      event.type === 'TOOL_RESULT' ? [[event.toolCallId, event.content]] : []
    )
  ).toEqual(commands.map(id => [id, D_DRIVE_EMPTY]))
})

const CommandRequestLine = z.looseObject({
  message: z.looseObject({
    id: z.number(),
    method: z.literal('item/commandExecution/requestApproval'),
    params: z.looseObject({
      threadId: z.string(),
      turnId: z.string(),
      itemId: z.string(),
      command: z.string(),
      cwd: z.string(),
    }),
  }),
})

function approvedByReviewer(request: z.infer<typeof CommandRequestLine>) {
  const {threadId, turnId, itemId, command, cwd} = request.message.params

  const shared = {
    threadId,
    turnId,
    startedAtMs: 1,
    reviewId: `review-${itemId}`,
    targetItemId: itemId,
    action: {type: 'command', source: 'unifiedExec', command, cwd},
  }

  return [
    {
      method: 'item/autoApprovalReview/started',
      params: {
        ...shared,
        review: {
          status: 'inProgress',
          riskLevel: null,
          userAuthorization: null,
          rationale: null,
        },
      },
    },
    {
      method: 'item/autoApprovalReview/completed',
      params: {
        ...shared,
        completedAtMs: 2,
        decisionSource: 'agent',
        review: {
          status: 'approved',
          riskLevel: 'low',
          userAuthorization: 'high',
          rationale: 'The user asked for this file.',
        },
      },
    },
  ].map(message => JSON.stringify({kind: 'out', message}))
}

it('under Auto, with an empty drive, fails each Subagent’s command the Reviewer approved that Codex never finished in words naming the drive', async () => {
  const commands = SUBAGENTS.subagents().flatMap(subagent => subagent.commands)

  const file = rearranged('subagents.ndjson', (lines, parsed) => {
    const requests = parsed.map(line => CommandRequestLine.safeParse(line))

    const answered = new Set(
      requests.flatMap(request =>
        request.success ? [request.data.message.id] : []
      )
    )

    const reviewed = lines.flatMap((line, at) => {
      const request = requests[at]

      if (request?.success) return approvedByReviewer(request.data)

      const {kind, message} = parsed[at] ?? {}

      return kind === 'in' &&
        message?.method === undefined &&
        message?.id !== undefined &&
        answered.has(message.id)
        ? []
        : [line]
    })

    return neverFinished(reviewed, commands)
  })

  const codex = await setUp([file], {
    sandbox: {available: true, emptyDrives: ['D:']},
    skip: skipping(
      'subagents.ndjson ran under Supervised: the test swaps each approval request for the Reviewer approving it, as under Auto.',
      'approvalPolicy'
    ),
  })

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'auto',
  })

  expect(
    events.flatMap(event =>
      event.type === 'TOOL_RESULT' ? [[event.toolCallId, event.content]] : []
    )
  ).toEqual(commands.map(id => [id, D_DRIVE_EMPTY]))
})

it('ends a Reply complete when one of its Subagents failed, that Subagent failed', async () => {
  const [first, second] = SUBAGENTS.subagents()

  if (!first || !second) throw new Error('The recording has two Subagents')

  const file = rearranged('subagents.ndjson', (lines, parsed) => {
    const firstEnded = lineOf(parsed, 'turn/completed', first.id)

    const failed = withParams(lines[firstEnded], params => ({
      ...params,
      turn: {
        ...params.turn,
        status: 'failed',
        error: {message: 'Stand-in failure.', codexErrorInfo: null},
      },
    }))

    return lines.map((line, at) => (at === firstEnded ? failed : line))
  })

  const codex = await setUp([file])

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  expect(finishedIn(events)).toEqual(
    [`${first.id} failed`, `${second.id} complete`].toSorted((a, b) =>
      a.localeCompare(b)
    )
  )
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'complete',
  })
})

it('ends a Reply whose own turn finished first only once each Subagent has, leaving out what Codex sends on a turn after it ended and each Subagent’s tokens from the Context size', async () => {
  const {id: threadId} = SUBAGENTS.thread('thread/start')
  const [first, second] = SUBAGENTS.subagents()

  if (!first || !second) throw new Error('The recording has two Subagents')

  let countedBeforeEnd = 0

  const file = rearranged('subagents.ndjson', (lines, parsed) => {
    const replyEnded = lineOf(parsed, 'turn/completed', threadId)
    const secondStarted = lineOf(parsed, 'turn/started', second.id)

    countedBeforeEnd = parsed
      .slice(0, secondStarted)
      .filter(
        line =>
          line.message?.method === 'thread/tokenUsage/updated' &&
          line.message.params?.threadId === threadId
      ).length

    const firstAnswered = lineOf(
      parsed,
      'item/completed',
      first.id,
      'agentMessage'
    )

    const firstEnded = lineOf(parsed, 'turn/completed', first.id)

    const late = withParams(lines[firstAnswered], params => ({
      ...params,
      item: {...params.item, id: 'late', text: 'LATE'},
    }))

    // A recording can hold the first Subagent's end before the second's start.
    const firstEndsAfter = Math.max(firstEnded, secondStarted)

    return lines.flatMap((line, at) => {
      const kept = at === replyEnded || at === firstEnded ? [] : [line]

      if (at === secondStarted) kept.push(lines[replyEnded] ?? '')

      if (at === firstEndsAfter) kept.push(lines[firstEnded] ?? '', late)

      return kept
    })
  })

  const codex = await setUp([file])

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  expect(finishedIn(events)).toEqual(
    [`${first.id} complete`, `${second.id} complete`].toSorted((a, b) =>
      a.localeCompare(b)
    )
  )
  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(countedBeforeEnd).toBeGreaterThan(0)
  expect(shown(events).contextSize).toBe(
    SUBAGENTS.turn(0).contextSizes[countedBeforeEnd - 1]
  )
  expect(JSON.stringify(events)).not.toContain('LATE')
})

it('ends a Reply whose own turn finished before any Subagent it started had begun its turn only once each Subagent has', async () => {
  const {id: threadId} = SUBAGENTS.thread('thread/start')
  const recorded = SUBAGENTS.subagents()
  const [first, second] = recorded

  if (!first || !second) throw new Error('The recording has two Subagents')

  const file = rearranged('subagents.ndjson', (lines, parsed) => {
    const replyEnded = lineOf(parsed, 'turn/completed', threadId)
    const secondStarted = lineOf(parsed, 'turn/started', second.id)

    const early = parsed
      .slice(0, secondStarted)
      .filter(line => line.message?.params?.threadId === first.id)

    const asked = new Set(early.flatMap(line => line.message?.id ?? []))

    // The first Subagent's whole turn can come before the second's start.
    const held = new Set(
      parsed.flatMap((line, at) => {
        const {method, id} = line.message ?? {}

        const answers =
          line.kind === 'in' &&
          method === undefined &&
          id !== undefined &&
          asked.has(id)

        return answers || early.includes(line) ? [at] : []
      })
    )

    return lines.flatMap((line, at) => {
      if (at === replyEnded || held.has(at)) return []

      if (at === secondStarted) {
        return [
          lines[replyEnded] ?? '',
          ...[...held].map(each => lines[each] ?? ''),
          line,
        ]
      }

      return [line]
    })
  })

  const codex = await setUp([file])

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  expect(finishedIn(events)).toEqual(
    recorded
      .map(subagent => `${subagent.id} complete`)
      .toSorted((a, b) => a.localeCompare(b))
  )
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'complete',
  })
})

it('saves each Subagent’s rollout in a copy of its own, under the name Codex gave it', async () => {
  const recorded = SUBAGENTS.subagents()

  if (recorded.length !== 2) throw new Error('The recording has two Subagents')
  const codex = await setUp(['subagents.ndjson'])

  await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  for (const subagent of recorded) {
    expect([...codex.store.filesOf('codex', subagent.id).keys()]).toEqual([
      SUBAGENTS.rolloutOf(subagent.id),
    ])
  }
})

it('resumes a Thread from the app’s copies alone, writing each Subagent’s rollout back and reading its thread before the resume, so a follow-up reaches it without counting it as the follow-up’s own Subagent, and saves its copy again', async () => {
  const [alpha] = SUBAGENT_SAVED.subagents()

  if (!alpha) throw new Error('The recording has a Subagent')

  const rollout = SUBAGENT_SAVED.rolloutOf(alpha.id)
  const opened = await setUp(['subagent-saved.ndjson'])

  const started = await opened.reply(SUBAGENT_PROMPT, null, {
    model: CHEAPEST_MODEL,
  })

  await opened.allClosed()

  const saved = opened.store.filesOf('codex', alpha.id).get(rollout)

  if (!saved) throw new Error('The app has no copy of the Subagent’s rollout')

  const codex = await setUp(['subagent-resumed.ndjson'], {store: opened.store})

  const followedUp = await codex.reply(FOLLOW_UP_PROMPT, recordedIn(started), {
    model: CHEAPEST_MODEL,
    subagentIds: [alpha.id],
  })

  const [report] = codex.reports()
  const methods = report?.methods ?? []
  const resumedAt = methods.indexOf('thread/resume')

  expect(report?.reads[0]).toBe(alpha.id)
  expect(methods.slice(0, resumedAt)).toContain('thread/read')
  expect(finishedIn(followedUp)).toEqual([`${alpha.id} complete`])
  expect(followedUp.filter(event => event.type === 'SUBAGENT_STARTED')).toEqual(
    []
  )

  const onDisk = fs.readFileSync(
    path.join(codex.configDir, ...rollout.split('/'))
  )

  const before = Buffer.from(saved.base64, 'base64')
  const resaved = codex.store.filesOf('codex', alpha.id).get(rollout)
  const after = Buffer.from(resaved?.base64 ?? '', 'base64')

  expect(onDisk.subarray(0, before.length).equals(before)).toBe(true)
  expect(after.length).toBeGreaterThan(before.length)
  expect(after.subarray(0, before.length).equals(before)).toBe(true)
})

it('keeps a Reply open while a Subagent given more work runs another turn, shows it running again, and finishes it again with its new answer', async () => {
  const {id: threadId} = SUBAGENTS.thread('thread/start')
  const recorded = SUBAGENTS.subagents()
  const [first, second] = recorded

  if (!first || !second) throw new Error('The recording has two Subagents')

  const file = rearranged('subagents.ndjson', (lines, parsed) => {
    const replyEnded = lineOf(parsed, 'turn/completed', threadId)
    const firstEnded = lineOf(parsed, 'turn/completed', first.id)

    const followUpStarted = withParams(
      lines[lineOf(parsed, 'turn/started', first.id)],
      asFollowUp
    )

    const followUpAnswered = withParams(
      lines[lineOf(parsed, 'item/completed', first.id, 'agentMessage')],
      params => ({
        ...params,
        turnId: 'follow-up',
        item: {...params.item, id: 'follow-up-answer', text: 'FOLLOW-UP'},
      })
    )

    const followUpEnded = withParams(lines[firstEnded], asFollowUp)

    return lines.flatMap((line, at) => {
      if (at === firstEnded) return [line, followUpStarted]

      if (at === replyEnded) return [line, followUpAnswered, followUpEnded]

      return [line]
    })
  })

  const codex = await setUp([file])

  const events = await codex.reply(SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    permissionMode: 'supervised',
  })

  expect(finishedIn(events)).toEqual(
    [
      `${first.id} complete`,
      `${first.id} complete`,
      `${second.id} complete`,
    ].toSorted((a, b) => a.localeCompare(b))
  )

  const followUpFinished = events.findLastIndex(
    event => event.type === 'SUBAGENT_FINISHED' && event.subagentId === first.id
  )

  expect(
    shown(events.slice(0, followUpFinished)).subagents.find(
      subagent => subagent.id === first.id
    )?.status
  ).toBe('running')
  expect(
    shown(events).subagents.find(subagent => subagent.id === first.id)?.result
  ).toBe('FOLLOW-UP')
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'complete',
  })
})

it('stops the Reply’s turn and each running Subagent’s, which a Stop of the Reply’s turn alone leaves running, and ends the Reply and both Subagents stopped', async () => {
  const codex = await setUp(['subagents-stopped.ndjson'])

  const events = await codex.reply(STOPPED_SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    stopWhen: seen => subagentsRunningIn(seen) === 2,
  })

  const recorded = STOPPED_SUBAGENTS.subagents()
  const {id: threadId} = STOPPED_SUBAGENTS.thread('thread/start')

  await codex.allClosed()

  expect(codex.reports()[0]?.interrupts).toEqual([
    {threadId, turnId: STOPPED_SUBAGENTS.turn(0).id},
    ...recorded.map(subagent => ({
      threadId: subagent.id,
      turnId: subagent.turnId,
    })),
  ])
  expect(finishedIn(events)).toEqual(
    recorded
      .map(subagent => `${subagent.id} stopped`)
      .toSorted((a, b) => a.localeCompare(b))
  )
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'stopped',
  })
})

it('stops a Subagent the Reply started whose own turn begins after the Stop, once it begins', async () => {
  const recorded = STOPPED_SUBAGENTS.subagents()
  const {id: threadId} = STOPPED_SUBAGENTS.thread('thread/start')
  const [first, second] = recorded

  if (!first || !second) throw new Error('The recording has two Subagents')

  const file = rearranged('subagents-stopped.ndjson', (lines, parsed) => {
    const interrupted = parsed.findIndex(
      line =>
        line.kind === 'in' &&
        line.message?.method === 'turn/interrupt' &&
        line.message.params?.threadId === second.id
    )

    const answered = parsed.findIndex(
      line =>
        line.kind === 'out' &&
        line.message?.method === undefined &&
        line.message?.id === parsed[interrupted]?.message?.id
    )

    const late = [
      lineOf(parsed, 'turn/started', second.id),
      interrupted,
      answered,
      lineOf(parsed, 'turn/completed', second.id),
    ]

    const replyInterrupted = parsed.findIndex(
      line =>
        line.kind === 'in' &&
        line.message?.method === 'turn/interrupt' &&
        line.message.params?.threadId === threadId
    )

    const replyAnswered = parsed.findIndex(
      line =>
        line.kind === 'out' &&
        line.message?.method === undefined &&
        line.message?.id === parsed[replyInterrupted]?.message?.id
    )

    // The harness awaits the Stop, which waits for the Reply's interrupt to be answered.
    const lateAfter = Math.max(
      lineOf(parsed, 'turn/completed', first.id),
      replyAnswered
    )

    return lines.flatMap((line, at) => {
      if (at === lateAfter)
        return [line, ...late.map(each => lines[each] ?? '')]

      const message = parsed[at]?.message

      if (
        message?.params?.threadId === second.id &&
        message.method !== 'thread/read'
      ) {
        return []
      }

      return [line]
    })
  })

  const codex = await setUp([file])

  const events = await codex.reply(STOPPED_SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    stopWhen: seen =>
      seen.filter(event => event.type === 'SUBAGENT_STARTED').length === 2,
  })

  await codex.allClosed()

  expect(codex.reports()[0]?.interrupts).toEqual([
    {threadId, turnId: STOPPED_SUBAGENTS.turn(0).id},
    ...recorded.map(subagent => ({
      threadId: subagent.id,
      turnId: subagent.turnId,
    })),
  ])
  expect(finishedIn(events)).toEqual(
    recorded
      .map(subagent => `${subagent.id} stopped`)
      .toSorted((a, b) => a.localeCompare(b))
  )
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'stopped',
  })
})

it('stops only the running Subagents’ turns when a Stop comes after the Reply’s own turn completed, and ends the Reply and both Subagents stopped', async () => {
  const {id: threadId} = STOPPED_SUBAGENTS.thread('thread/start')
  const recorded = STOPPED_SUBAGENTS.subagents()

  const file = rearranged('subagents-stopped.ndjson', (lines, parsed) => {
    const replyInterrupted = parsed.findIndex(
      line =>
        line.kind === 'in' &&
        line.message?.method === 'turn/interrupt' &&
        line.message.params?.threadId === threadId
    )

    const answered = parsed.findIndex(
      line =>
        line.kind === 'out' &&
        line.message?.method === undefined &&
        line.message?.id === parsed[replyInterrupted]?.message?.id
    )

    const replyEnded = lineOf(parsed, 'turn/completed', threadId)

    const completed = withParams(lines[replyEnded], params => ({
      ...params,
      turn: {...params.turn, status: 'completed'},
    }))

    const lastStep = parsed.findLastIndex(
      (line, at) =>
        at < replyInterrupted && line.message?.method === 'item/started'
    )

    return lines.flatMap((line, at) => {
      if ([replyInterrupted, answered, replyEnded].includes(at)) return []

      if (at === lastStep) return [completed, line]

      return [line]
    })
  })

  const codex = await setUp([file])

  const events = await codex.reply(STOPPED_SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
    stopWhen: seen => subagentsRunningIn(seen) === 2,
  })

  await codex.allClosed()

  expect(codex.reports()[0]?.interrupts).toEqual(
    recorded.map(subagent => ({threadId: subagent.id, turnId: subagent.turnId}))
  )
  expect(finishedIn(events)).toEqual(
    recorded
      .map(subagent => `${subagent.id} stopped`)
      .toSorted((a, b) => a.localeCompare(b))
  )
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'stopped',
  })
})

it('names a Reply signed out when its turn fails and Codex then has no account', async () => {
  const file = rearranged('started.ndjson', (lines, parsed) => {
    const at = parsed.findIndex(
      line => line.message?.method === 'turn/completed'
    )

    const failed = withParams(lines[at], params => ({
      ...params,
      turn: {
        ...params.turn,
        status: 'failed',
        error: {
          message: 'workspace routing discovery unauthorized (401)',
          codexErrorInfo: 'other',
        },
      },
    }))

    return [
      ...lines.slice(0, at),
      failed,
      JSON.stringify({
        kind: 'in',
        message: {id: 900, method: 'account/read', params: {}},
      }),
      JSON.stringify({
        kind: 'out',
        message: {id: 900, result: {account: null}},
      }),
      '{"kind":"end"}',
    ]
  })

  const codex = await setUp([file])

  const events = await codex.reply(FIRST_PROMPT)

  await codex.allClosed()

  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {code: 'signed-out'},
  })
  expect(codex.reports()[0]?.ended).toBe('input-closed')
})

it('interrupts the running Subagents of a Reply whose own turn failed', async () => {
  const {id: threadId} = STOPPED_SUBAGENTS.thread('thread/start')
  const recorded = STOPPED_SUBAGENTS.subagents()

  const file = rearranged('subagents-stopped.ndjson', (lines, parsed) => {
    const interrupts = parsed.flatMap((line, at) =>
      line.kind === 'in' && line.message?.method === 'turn/interrupt'
        ? [at]
        : []
    )

    const [replyInterrupted = 0, ...subagentsInterrupted] = interrupts

    const asked = new Set(
      subagentsInterrupted.map(at => parsed[at]?.message?.id)
    )

    const answers = parsed.flatMap((line, at) =>
      line.kind === 'out' &&
      line.message?.method === undefined &&
      asked.has(line.message?.id)
        ? [at]
        : []
    )

    const failed = withParams(
      lines[lineOf(parsed, 'turn/completed', threadId)],
      params => ({
        ...params,
        turn: {
          ...params.turn,
          status: 'failed',
          error: {
            message: 'Stand-in failure.',
            codexErrorInfo: 'contextWindowExceeded',
          },
        },
      })
    )

    return [
      ...lines.slice(0, replyInterrupted),
      failed,
      ...subagentsInterrupted.map(at => lines[at] ?? ''),
      ...answers.map(at => lines[at] ?? ''),
      '{"kind":"end"}',
    ]
  })

  const codex = await setUp([file])

  const events = await codex.reply(STOPPED_SUBAGENTS_PROMPT, null, {
    model: CHEAPEST_MODEL,
  })

  await codex.allClosed()

  expect(events.at(-1)).toMatchObject({type: 'RUN_FINISHED', status: 'failed'})
  expect(codex.reports()[0]?.interrupts).toEqual(
    recorded.map(subagent => ({threadId: subagent.id, turnId: subagent.turnId}))
  )
  expect(codex.reports()[0]?.ended).toBe('input-closed')
})
