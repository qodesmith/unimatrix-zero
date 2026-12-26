import type {FakeClaudeOptions, RecordedLine} from './replay'
import type {QueryFn} from './session'
import type {
  Options,
  Query,
  SDKAssistantMessageError,
  SDKPartialAssistantMessage,
  SDKResultSuccess,
} from '@anthropic-ai/claude-agent-sdk'
import type {HostAttachment} from '@uz/contract/attachments'
import type {
  HostMcpServerStatus,
  ReplyRecorded,
  ReplyRequest,
  ReplySession,
  SandboxProbed,
  SessionRef,
  StartReplyEvent,
  Thread,
} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {ApprovalGrant, PermissionMode} from '@uz/contract/permissions'
import type {
  Model,
  SandboxAvailability,
  UsageReport,
} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {SkillConfig} from '@uz/contract/skills'
import type {TreeTools} from '@uz/contract/tools'
import type {ApprovalAnswer} from '@uz/contract/turns'

import {
  attachedFiles,
  byPathOnly,
  PDF_BASE64,
  PNG_BASE64,
  SHRUNK_BASE64,
} from '#modules/test-attachments/main'
import {heldIdle} from '#modules/test-idle/main'
import {FAKE_MCP_SERVER_ID, fakeMcpServer} from '#modules/test-mcp-server/main'
import {RECORDED_TREE_ID} from '#modules/test-recordings/main'
import {fakeStore} from '#modules/test-store/main'
import {explainingLabels} from '#modules/thread-replay/main'
import {query} from '@anthropic-ai/claude-agent-sdk'
import {fromPartial} from '@total-typescript/shoehorn'
import {isReplyEvent} from '@uz/contract/host'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {foldReplyEvent, foldSubagentSteps, NEW_REPLY} from '@uz/contract/turns'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'
import {z} from 'zod'

import {createClaudeDriver, spawnClaude} from './main'
import {
  inFolder,
  readRecording,
  recordedModels,
  recordedReply,
  recordedSubagents,
  recordedUsageCount,
  recordedWorkingCopy,
} from './recorded-replies'
import {
  fakeClaudeEnv,
  FakeClaudeRunSchema,
  RecordedLineSchema,
  RECORDINGS,
  replayClaude,
  TOOLS_BUT_SUBAGENTS,
} from './replay'
import {projectKeyOf} from './transcripts'
import {USAGE_READ} from './usage'

const DEFAULT_COMPACTION_SETTINGS: CompactionSettings = {
  auto: true,
  threshold: null,
}

const FIRST_REPLY = recordedReply('warm.ndjson', 0)
const SECOND_REPLY = recordedReply('warm.ndjson', 1)
const RESUMED_REPLY = recordedReply('resumed.ndjson', 0)
const FORKED_REPLY = recordedReply('forked.ndjson', 0)
const STOPPED_REPLY = recordedReply('stopped.ndjson', 0)
const ASKED_REPLY = recordedReply('stopped.ndjson', 1)
const TEAL_REPLY = recordedReply('rewound-warm.ndjson', 0)
const OTTER_REPLY = recordedReply('rewound-warm.ndjson', 1)
const REWOUND_REPLY = recordedReply('rewound.ndjson', 0)
const COMPACTING_REPLY = recordedReply('compacted.ndjson', 2)
const TOOLS_REPLY = recordedReply('tools.ndjson', 0)
const SUBAGENTS_REPLY = recordedReply('subagents.ndjson', 0)

const SESSION_ID = FIRST_REPLY.sessionId
const FIRST_MESSAGE = FIRST_REPLY.messageId
const SECOND_MESSAGE = SECOND_REPLY.messageId
const RESUMED_MESSAGE = RESUMED_REPLY.messageId
const FORKED_SESSION_ID = FORKED_REPLY.sessionId
const FORKED_MESSAGE = FORKED_REPLY.messageId

const STOPPED_SESSION_ID = STOPPED_REPLY.sessionId
const STOPPED_MESSAGE = STOPPED_REPLY.messageId
const ASKED_MESSAGE = ASKED_REPLY.messageId

const REWOUND_SESSION_ID = TEAL_REPLY.sessionId
const TEAL_MESSAGE = TEAL_REPLY.messageId
const OTTER_MESSAGE = OTTER_REPLY.messageId
const REWOUND_MESSAGE = REWOUND_REPLY.messageId
const MODEL = 'claude-haiku-5-5'

function again(uuid: string) {
  return `cccccccc${uuid.slice(8)}`
}

const THIRD_MESSAGE = again(SECOND_MESSAGE)

type Streamed = StartReplyEvent

const cleanUps: (() => Promise<void>)[] = []
const changedSettings: string[] = []

afterEach(async () => {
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

function edited(name: string, edit: (lines: RecordedLine[]) => RecordedLine[]) {
  const file = path.join(folder('uz-recording-'), name)
  fs.writeFileSync(
    file,
    edit(readRecording(name))
      .map(line => `${JSON.stringify(line)}\n`)
      .join('')
  )

  return file
}

function stopsWhere(stopAfterDeltas?: number, stopAtSubagentStep = false) {
  let deltas = 0

  return (event: Streamed) =>
    (event.type === 'RUN_STARTED' && stopAfterDeltas === 0) ||
    (event.type === 'TEXT_DELTA' && ++deltas === stopAfterDeltas) ||
    (stopAtSubagentStep &&
      event.type === 'TOOL_CALL_START' &&
      event.subagentId !== undefined)
}

function skipping(reason: string, fields: string[], run?: number) {
  return {skip: fields.map(field => ({field, reason, run}))}
}

function noRecordingOf(...runs: number[]) {
  return {
    skip: runs.map(run => ({
      field: '*',
      reason:
        'No recording was made of a one-shot or of the claude that lists the Models.',
      run,
    })),
  }
}

const RECORDED_ON_A_MAC = skipping(
  'warm.ndjson ran on a Mac, and the driver names another tool on Windows.',
  ['--tools']
)

const RESUMED_FROM_DISK = skipping(
  'The fallback resumes from the transcript in the config folder, and the recording from the SDK’s temporary one.',
  ['env.CLAUDE_CONFIG_DIR'],
  2
)

const COMPACTED_EARLY = skipping(
  'The live test lowers the size claude compacts at through a variable the app never sets, so no replay sends it.',
  ['env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE']
)

function signingIn({options}: Parameters<QueryFn>[0]) {
  return options.persistSession === false && options.maxTurns === undefined
}

function connectedAtOnce({options}: Parameters<QueryFn>[0]) {
  const ended = Promise.withResolvers<IteratorResult<never>>()

  return fromPartial<Query>({
    async mcpServerStatus() {
      return Object.keys(options.mcpServers ?? {}).map(name => ({
        name,
        status: 'connected' as const,
      }))
    },
    close() {
      ended.resolve({done: true, value: undefined})
    },
    async return() {
      return {done: true, value: undefined}
    },
    async next() {
      return ended.promise
    },
    [Symbol.asyncIterator]() {
      return this
    },
  })
}

async function setUp(
  recordings: string[],
  behavior: FakeClaudeOptions = {},
  store = fakeStore(),
  platform: NodeJS.Platform = 'darwin',
  workingCopy = folder('uz-claude-tree-'),
  sandbox: SandboxAvailability = {available: true}
) {
  const fake = await replayClaude()
  cleanUps.push(fake.cleanUp)
  // The app keeps the Tree's Skill sets beside the config folder.
  const configDir = path.join(folder('uz-claude-providers-'), 'claude')
  fs.mkdirSync(configDir)
  const reports = folder('uz-claude-reports-')
  const idle = heldIdle()
  const silence = heldIdle()
  const exits: Promise<unknown>[] = []
  const environments: NodeJS.ProcessEnv[] = []
  const queried: Options[] = []
  const queries: Query[] = []
  const closedThroughSdk = {count: 0}
  const developerTools = {present: true}

  const driver = createClaudeDriver({
    store: store.client,
    query: params => {
      if (signingIn(params)) return connectedAtOnce(params)

      queried.push(params.options)
      const running = query(params)
      queries.push(running)
      const close = running.close.bind(running)

      running.close = () => {
        closedThroughSdk.count += 1
        close()
      }

      return running
    },
    spawn: options => {
      environments.push(options.env)
      const child = spawnClaude(options)
      exits.push(once(child, 'exit').catch(() => undefined))

      return child
    },
    env: {
      PATH: process.env.PATH ?? '',
      ...fakeClaudeEnv(
        recordings.map(name =>
          path.isAbsolute(name) ? name : path.join(RECORDINGS, name)
        ),
        reports,
        configDir,
        behavior
      ),
    },
    hasDeveloperTools: async () => developerTools.present,
    platform,
    probe: async () => sandbox,
    whenIdle: idle.whenIdle,
    whenSilent: silence.whenIdle,
  })

  const treeId = RECORDED_TREE_ID

  interface ReplyOptions {
    stopAfterDeltas?: number
    stopAtSubagentStep?: boolean
    systemPrompt?: string
    replyId?: string
    model?: string
    messageId?: ReplyRequest['prompt']['messageId']
    compactionSettings?: CompactionSettings
    thread?: Thread
    attachments?: HostAttachment[]
    tools?: TreeTools
    permissionMode?: PermissionMode
    hiddenFolders?: string[]
    treesFolder?: string
    workingCopiesFolder?: string
    attachmentFolders?: ReplyRequest['attachmentFolders']
    grants?: ApprovalGrant[]
    mcpServers?: McpServerConfig[]
    skills?: SkillConfig[]
    answers?: (ApprovalAnswer | 'stop')[]
  }

  const vendorProgram = {
    program: {
      path: fake.program,
      build: {url: 'https://example.com/claude', sha256: '', size: 0},
    },
    configDir,
    developerDir: path.join(configDir, 'developer'),
    gitFolder: path.join(configDir, 'git'),
    helpers: {folder: path.join(configDir, 'helpers'), programs: []},
  }

  function answering(replyId: string, answers: ReplyOptions['answers'] = []) {
    const left = [...answers]

    return async (event: Streamed) => {
      if (event.type !== 'APPROVAL_REQUESTED') return

      const answer = left.shift() ?? 'deny'

      await (answer === 'stop'
        ? driver.stop(replyId)
        : driver.answerApproval(event.approvalId, answer))
    }
  }

  async function reply(
    text: string,
    session: SessionRef | ReplySession | null = null,
    {
      stopAfterDeltas,
      stopAtSubagentStep,
      replyId = crypto.randomUUID(),
      model = 'haiku',
      messageId = crypto.randomUUID(),
      compactionSettings = DEFAULT_COMPACTION_SETTINGS,
      thread = [],
      attachments = [],
      answers,
      ...given
    }: ReplyOptions = {}
  ) {
    const events: Streamed[] = []
    const stopsAt = stopsWhere(stopAfterDeltas, stopAtSubagentStep)
    const answer = answering(replyId, answers)

    for await (const event of driver.startReply({
      treeId,
      replyId,
      model,
      systemPrompt: '',
      prompt: {text, attachments, messageId},
      vendorProgram,
      workingCopy,
      session: session && {type: 'continue', ...session},
      thread,
      subagentIds: [],
      compactionSettings,
      systemPromptChanged: false,
      tools: TOOLS_BUT_SUBAGENTS,
      permissionMode: 'full-access',
      hiddenFolders: [],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
      attachmentFolders: {
        own: '/tree-attachments/own',
        all: '/tree-attachments',
      },
      mcpServers: [],
      skills: [],
      skillRoots: [],
      grants: [],
      ...given,
    })) {
      events.push(event)

      if (stopsAt(event)) await driver.stop(replyId)

      await answer(event)
    }

    return events
  }

  function reportsSoFar() {
    return fs
      .readdirSync(reports)
      .toSorted((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
      .map(file =>
        FakeClaudeRunSchema.parse(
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

  // Windows can't remove a folder while a `claude` still runs in it.
  cleanUps.push(async () => {
    idle.pass()
    await Promise.all(exits)
    changedSettings.push(
      ...reportsSoFar().flatMap(report => report.changed ?? [])
    )
  })

  return {
    driver,
    vendorProgram,
    configDir,
    workingCopy,
    projectKey: projectKeyOf(configDir),
    store,
    reply,
    reports: reportsSoFar,
    environments,
    queried,
    queries,
    closedThroughSdk: () => closedThroughSdk.count,
    developerTools,
    allClosed,
    passSilence: silence.pass,
  }
}

function recordedIn(events: Streamed[]) {
  const recorded = events.find(
    (event): event is ReplyRecorded => event.type === 'REPLY_RECORDED'
  )

  if (!recorded) throw new Error('The Reply was not recorded')

  return recorded.session
}

function replyEvents(events: Streamed[]) {
  return events.filter(isReplyEvent)
}

function shown(events: Streamed[]) {
  return replyEvents(events).reduce(foldReplyEvent, NEW_REPLY)
}

function textOf(events: Streamed[]) {
  return shown(events)
    .content.flatMap(part => (part.type === 'text' ? [part.text] : []))
    .join('')
}

const FIRST_PROMPT = 'Reply with the single word TEAL.'
const SECOND_PROMPT = 'Now reply with the single word OTTER.'
const THIRD_PROMPT = 'Which two words did you reply with? Just the words.'
const FORK_PROMPT = 'Which word did you reply with? Just the word.'
const COUNT_PROMPT = 'Count from 1 to 300, one number per line.'
const ASK_PROMPT = 'What did I ask you to do? Answer in five words.'

it('runs claude in the Tree’s folder with full access, its tools for files, commands and the web but no Subagents, and its own prompt rendered afresh', async () => {
  const claude = await setUp(['warm.ndjson'])
  await claude.reply(FIRST_PROMPT)
  const [report] = claude.reports()

  expect(report?.cwd).toBe(claude.workingCopy)
  expect(report?.args).toEqual(
    expect.arrayContaining([
      '--tools=Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,WebFetch,WebSearch',
      '--disallowedTools=Agent',
      '--permission-mode=bypassPermissions',
      '--allow-dangerously-skip-permissions',
      '--setting-sources=',
      '--strict-mcp-config',
    ])
  )
  expect(report?.systemPrompt).toEqual([])
  expect(report?.appendedPrompt).toBe('')
  expect(report?.promptSnapshot).toBe(false)
})

it('shows each tool call with its arguments and result, the text after them a part of its own', async () => {
  const claude = await setUp(['tools.ndjson'])
  const events = await claude.reply('Write notes.txt, then cat it.')
  const [write, bash] = TOOLS_REPLY.toolCalls

  expect(shown(events).content).toEqual([
    {
      type: 'tool-call',
      toolCallId: expect.any(String),
      toolName: 'Write',
      args: expect.stringContaining(JSON.stringify(write?.input.content)),
      result: {
        content: expect.stringMatching(
          /^File created successfully at: \S+\/notes\.txt/
        ),
        isError: false,
      },
    },
    {
      type: 'tool-call',
      toolCallId: expect.any(String),
      toolName: 'Bash',
      args: expect.stringContaining(JSON.stringify(bash?.input.command)),
      result: {content: bash?.result, isError: false},
    },
    {type: 'text', text: TOOLS_REPLY.text},
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

function isOut(line: RecordedLine, ...parts: string[]) {
  return (
    line.kind === 'out' &&
    parts.every(part => JSON.stringify(line.message).includes(part))
  )
}

const LIVE_SYSTEM_PROMPT = 'You answer in as few words as you can.'

const SUBAGENTS_PROMPT = 'Start two Subagents, one inside another.'

function withSubagents(options: {stopAtSubagentStep?: boolean} = {}) {
  return {
    ...options,
    tools: DEFAULT_TREE_TOOLS,
    systemPrompt: LIVE_SYSTEM_PROMPT,
  }
}

it('runs claude with Subagents on with the Agent tool, in the foreground only, offering only the app’s own Subagent under the Tree’s System prompt', async () => {
  const claude = await setUp(['subagents.ndjson'])
  await claude.reply(SUBAGENTS_PROMPT, null, withSubagents())
  const [report] = claude.reports()

  expect(report?.args).toContain(
    '--tools=Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,Agent,WebFetch,WebSearch'
  )
  expect(report?.args).not.toContain('--disallowedTools=Agent')
  expect(claude.environments[0]).toMatchObject({
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1',
  })
  expect(Object.keys(claude.queried[0]?.agents ?? {})).toEqual(['general'])
  expect(claude.queried[0]?.agents?.general?.prompt).toMatch(
    new RegExp(`^${LIVE_SYSTEM_PROMPT.replaceAll('.', '\\.')}\\n\\n\\S`)
  )
})

it('shows each Subagent as a row of its own, nested under the one that started it, with its steps apart from the Reply’s content and its tokens apart from the Reply’s', async () => {
  const claude = await setUp(['subagents.ndjson'])
  const events = await claude.reply(SUBAGENTS_PROMPT, null, withSubagents())
  const recorded = recordedSubagents('subagents.ndjson')
  const reply = shown(events)

  expect(recorded).toHaveLength(3)
  expect(reply.subagents).toEqual(
    recorded.map(subagent => ({
      id: subagent.id,
      parentId: subagent.parentId,
      toolCallId: subagent.toolCallId,
      task: subagent.task,
      model: subagent.model,
      status: 'complete',
      tokens: subagent.tokens,
      result: subagent.summary,
    }))
  )

  const steps = replyEvents(events).reduce(foldSubagentSteps, {})

  for (const subagent of recorded) {
    expect(
      steps[subagent.id]?.map(part =>
        part.type === 'text' ? part.text : part.toolName
      )
    ).toEqual(subagent.steps)
    expect(
      steps[subagent.id]?.filter(
        part => part.type === 'tool-call' && part.result === null
      )
    ).toEqual([])
  }

  expect(
    reply.content.map(part =>
      part.type === 'text' ? part.text : part.toolName
    )
  ).toEqual(['Agent', 'Agent', SUBAGENTS_REPLY.text])
  expect(events.filter(event => event.type === 'TOKENS')).toHaveLength(
    recordedUsageCount('subagents.ndjson')
  )
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('ends a Reply complete when one of its Subagents failed, that Subagent failed', async () => {
  const recorded = recordedSubagents('subagents.ndjson')
  const failedId = recorded[0]?.id

  const failing = edited('subagents.ndjson', lines =>
    lines.map(line =>
      line.kind === 'out' &&
      line.message.subtype === 'task_notification' &&
      line.message.task_id === failedId
        ? {...line, message: {...line.message, status: 'failed'}}
        : line
    )
  )

  const claude = await setUp([failing])
  const events = await claude.reply(SUBAGENTS_PROMPT, null, withSubagents())

  expect(
    shown(events).subagents.map(subagent => [subagent.id, subagent.status])
  ).toEqual(
    recorded.map(subagent => [
      subagent.id,
      subagent.id === failedId ? 'failed' : 'complete',
    ])
  )
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'complete',
  })
})

it('ends a Reply stopped while its Subagent runs a command as stopped, the Subagent stopped with no result, its command cut off with none and its call refused', async () => {
  const claude = await setUp(['subagent-stopped.ndjson'])

  const events = await claude.reply(
    SUBAGENTS_PROMPT,
    null,
    withSubagents({stopAtSubagentStep: true})
  )

  const [recorded] = recordedSubagents('subagent-stopped.ndjson')

  expect(shown(events).subagents).toEqual([
    {
      id: recorded?.id,
      parentId: null,
      toolCallId: recorded?.toolCallId,
      task: recorded?.task,
      model: recorded?.model,
      status: 'stopped',
      tokens: recorded?.tokens,
      result: null,
    },
  ])

  const steps = replyEvents(events).reduce(foldSubagentSteps, {})

  expect(steps[recorded?.id ?? '']).toEqual([
    expect.objectContaining({toolName: 'Bash', result: null}),
  ])
  expect(shown(events).content).toEqual([
    expect.objectContaining({
      toolCallId: recorded?.toolCallId,
      result: expect.objectContaining({isError: true}),
    }),
  ])

  const parentReply = recordedReply('subagent-stopped.ndjson', 0)

  expect(recordedIn(events)).toEqual({
    sessionId: parentReply.sessionId,
    messageId: parentReply.messageId,
  })
  expect(events.at(-1)).toMatchObject({status: 'stopped'})
})

it('replaces only the text after a tool call when its message ends other than it streamed', async () => {
  const streamedText = `"text":${JSON.stringify(TOOLS_REPLY.text)}`
  const endedText = `${TOOLS_REPLY.text}.`

  const ended = edited('tools.ndjson', lines => {
    const start = lines.findIndex(line => isOut(line, '"message_start"'))
    const write = lines.find(line => isOut(line, '"assistant"', '"Write"'))

    if (write?.kind !== 'out') throw new Error('No Write message')

    const said: RecordedLine = {
      kind: 'out',
      message: {
        ...write.message,
        uuid: '11111111-1111-4111-8111-111111111111',
        message: {
          ...z.looseObject({}).parse(write.message.message),
          content: [{type: 'text', text: 'Let me write it.'}],
        },
      },
    }

    return [
      ...lines.slice(0, start),
      said,
      ...lines
        .slice(start)
        .map(line =>
          isOut(line, '"assistant"', streamedText)
            ? RecordedLineSchema.parse(
                JSON.parse(
                  JSON.stringify(line).replace(
                    streamedText,
                    `"text":${JSON.stringify(endedText)}`
                  )
                )
              )
            : line
        ),
    ]
  })

  const claude = await setUp([ended])
  const events = await claude.reply('Write notes.txt, then cat it.')

  expect(
    shown(events).content.map(part =>
      part.type === 'text' ? part.text : part.toolName
    )
  ).toEqual(['Let me write it.', 'Write', 'Bash', endedText])
})

const MessageDeltaSchema = z.looseObject({
  type: z.literal('stream_event'),
  event: z.looseObject({type: z.literal('message_delta')}),
})

const ResultLineSchema = z.looseObject({type: z.literal('result')})

function withUsage(
  name: string,
  modelUsages: Record<string, {contextWindow: number}>[] = []
) {
  let results = 0

  return edited(name, lines =>
    lines.map(line => {
      const ended =
        line.kind === 'out' ? MessageDeltaSchema.safeParse(line.message) : null

      const result =
        line.kind === 'out' ? ResultLineSchema.safeParse(line.message) : null

      if (result?.success) {
        const modelUsage = modelUsages[results] ?? {
          [MODEL]: {contextWindow: 200_000},
        }

        results += 1

        return {kind: 'out', message: {...result.data, modelUsage}}
      }

      return ended?.success
        ? {
            kind: 'out',
            message: {
              ...ended.data,
              event: {
                ...ended.data.event,
                usage: {
                  input_tokens: 2,
                  cache_creation_input_tokens: 157,
                  cache_read_input_tokens: 586,
                  output_tokens: 12,
                },
              },
            },
          }
        : line
    })
  )
}

it('streams a Reply, records where Claude saved it, and reports its Context size', async () => {
  const claude = await setUp([withUsage('warm.ndjson')])

  const events = await claude.reply(FIRST_PROMPT)

  expect(events[0]?.type).toBe('RUN_STARTED')
  expect(textOf(events)).toBe(FIRST_REPLY.text)
  expect(shown(events).contextSize).toBe(757)
  expect(events.slice(-2)).toEqual([
    expect.objectContaining({
      type: 'REPLY_RECORDED',
      model: MODEL,
      session: {sessionId: SESSION_ID, messageId: FIRST_MESSAGE},
    }),
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'RUN_FINISHED',
      status: 'complete',
      contextWindow: 200_000,
    },
  ])
  expect(
    claude.store
      .entriesOf(claude.projectKey, SESSION_ID)
      .map(entry => entry.uuid)
  ).toContain(FIRST_MESSAGE)

  await claude.reply(SECOND_PROMPT, recordedIn(events))
  await claude.allClosed()
})

const RateLimitLineSchema = z.looseObject({
  type: z.literal('rate_limit_event'),
  rate_limit_info: z.looseObject({
    unifiedWindows: z.looseObject({
      five_hour: z.looseObject({utilization: z.number(), resetsAt: z.number()}),
      seven_day: z.looseObject({utilization: z.number(), resetsAt: z.number()}),
    }),
  }),
})

function rateLimitLineIn(name: string) {
  const line = readRecording(name).find(
    each =>
      each.kind === 'out' && RateLimitLineSchema.safeParse(each.message).success
  )

  if (line?.kind !== 'out') throw new Error(`${name} has no rate_limit_event`)

  return line
}

function windowsFrom(name: string) {
  const {five_hour: fiveHour, seven_day: sevenDay} = RateLimitLineSchema.parse(
    rateLimitLineIn(name).message
  ).rate_limit_info.unifiedWindows

  return (
    [
      ['five_hour', 300, fiveHour],
      ['seven_day', 10_080, sevenDay],
    ] as const
  ).map(([id, minutes, {utilization, resetsAt}]) => ({
    id,
    minutes,
    model: null,
    usedPercent: expect.closeTo(utilization * 100, 5),
    resetsAt: new Date(resetsAt * 1000).toISOString(),
  }))
}

const USAGE_ANSWER = {
  rate_limits: {
    five_hour: {utilization: 3, resets_at: '2026-12-16T03:40:00.312412+00:00'},
  },
}

const USAGE_READ_REPORT: UsageReport = {
  windows: [
    {
      id: 'five_hour',
      minutes: 300,
      model: null,
      usedPercent: 3,
      resetsAt: '2026-12-16T03:40:00.312Z',
    },
  ],
  partial: false,
  onCredits: false,
  readable: true,
}

it('reports both windows a Turn’s rate-limit event brings', async () => {
  const claude = await setUp(['warm.ndjson'])
  const reports: UsageReport[] = []
  claude.driver.onUsage(report => reports.push(report))

  await claude.reply(FIRST_PROMPT)

  expect(reports).toEqual([
    {
      windows: windowsFrom('warm.ndjson'),
      partial: true,
      onCredits: false,
      readable: true,
    },
  ])
})

it('reads usage on a warm `claude`, asked or not, starting no other', async () => {
  const claude = await setUp(['warm.ndjson'])
  await claude.reply(FIRST_PROMPT)
  const reports: UsageReport[] = []
  claude.driver.onUsage(report => reports.push(report))
  const [warm] = claude.queries
  Reflect.set(warm ?? {}, USAGE_READ, async () => USAGE_ANSWER)

  await claude.driver.readUsage(claude.vendorProgram, false)
  await claude.driver.readUsage(claude.vendorProgram, true)

  expect(reports).toEqual([USAGE_READ_REPORT, USAGE_READ_REPORT])
  expect(claude.queries).toHaveLength(1)
})

it('marks what each later Turn brings unreadable once the SDK drops the experimental read', async () => {
  const twice = edited('warm.ndjson', lines => {
    const second = lines.findLastIndex(
      line => line.kind === 'in' && line.message.type === 'user'
    )

    return lines.toSpliced(second + 1, 0, rateLimitLineIn('warm.ndjson'))
  })

  const claude = await setUp([twice])
  const first = await claude.reply(FIRST_PROMPT)
  const reports: UsageReport[] = []
  claude.driver.onUsage(report => reports.push(report))
  const [warm] = claude.queries
  Reflect.set(warm ?? {}, USAGE_READ, undefined)

  await claude.driver.readUsage(claude.vendorProgram, true)
  await claude.reply(SECOND_PROMPT, recordedIn(first))

  expect(reports).toEqual([
    {windows: [], partial: true, onCredits: false, readable: false},
    {
      windows: windowsFrom('warm.ndjson'),
      partial: true,
      onCredits: false,
      readable: false,
    },
  ])
})

async function warmThread(claude: Awaited<ReturnType<typeof setUp>>) {
  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))
  await claude.allClosed()

  fs.rmSync(path.join(claude.configDir, 'projects'), {
    recursive: true,
    force: true,
  })

  return recordedIn(second)
}

it('resumes a cold session from the app’s copy alone', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'])
  const session = await warmThread(claude)

  const third = await claude.reply(THIRD_PROMPT, session)

  expect(textOf(third)).toBe(RESUMED_REPLY.text)
  expect(recordedIn(third)).toEqual({
    sessionId: SESSION_ID,
    messageId: RESUMED_MESSAGE,
  })

  await claude.allClosed()
  const [, resumed] = claude.reports()

  expect(resumed?.args).toContain(`--resume=${SESSION_ID}`)
  expect(resumed?.resumedFrom).toEqual(
    expect.arrayContaining([FIRST_MESSAGE, SECOND_MESSAGE])
  )
  expect(resumed?.configDir).not.toBe(claude.configDir)
})

it('forks the session through a mid-Thread Reply into a new session, leaving the warm one alone', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson', 'forked.ndjson'])
  const session = await warmThread(claude)
  await claude.reply(THIRD_PROMPT, session)

  const first = {sessionId: SESSION_ID, messageId: FIRST_MESSAGE}
  const forked = await claude.reply(FORK_PROMPT, {...first, type: 'fork'})

  expect(textOf(forked)).toBe(FORKED_REPLY.text)
  expect(recordedIn(forked)).toEqual({
    sessionId: FORKED_SESSION_ID,
    messageId: FORKED_MESSAGE,
  })
  expect(
    claude.store
      .entriesOf(claude.projectKey, FORKED_SESSION_ID)
      .map(entry => entry.uuid)
  ).toEqual(expect.arrayContaining([FIRST_MESSAGE, FORKED_MESSAGE]))

  const [, resumed, fork] = claude.reports()

  expect(resumed?.ended).toBeNull()
  expect(fork?.args).toEqual(
    expect.arrayContaining([
      `--resume=${SESSION_ID}`,
      `--resume-session-at=${FIRST_MESSAGE}`,
      '--fork-session',
    ])
  )
  expect(fork?.resumedFrom).toEqual(
    expect.arrayContaining([FIRST_MESSAGE, SECOND_MESSAGE])
  )
  expect(fork?.prompts).toEqual([FORK_PROMPT])

  await claude.allClosed()
  expect(claude.reports().map(report => report.ended)).toEqual([
    'input-closed',
    'input-closed',
    'input-closed',
  ])
})

const REACHING = {
  sessionId: SESSION_ID,
  messageId: FIRST_MESSAGE,
  type: 'fork',
  servedThrough: FIRST_MESSAGE,
} as const

it('forks from the app’s copy of the session served only through a Reply', async () => {
  const claude = await setUp(['warm.ndjson', 'forked.ndjson'])
  await warmThread(claude)

  const forked = await claude.reply(FORK_PROMPT, REACHING)
  const [, fork] = claude.reports()

  expect(textOf(forked)).toBe(FORKED_REPLY.text)
  expect(fork?.configDir).not.toBe(claude.configDir)
  expect(fork?.resumedFrom.at(-1)).toBe(FIRST_MESSAGE)
  expect(fork?.resumedFrom).not.toContain(SECOND_MESSAGE)

  await claude.allClosed()
})

it('writes the transcript back only through that Reply when forking from the store fails', async () => {
  const claude = await setUp(
    ['warm.ndjson', 'forked.ndjson', 'forked.ndjson'],
    {refuseStore: true, ...RESUMED_FROM_DISK}
  )

  await warmThread(claude)

  const forked = await claude.reply(FORK_PROMPT, REACHING)
  const [, refused, fallback] = claude.reports()

  expect(textOf(forked)).toBe(FORKED_REPLY.text)
  expect(refused?.ended).toBe('refused')
  expect(fallback?.configDir).toBe(claude.configDir)
  expect(fallback?.resumedFrom.at(-1)).toBe(FIRST_MESSAGE)
  expect(fallback?.resumedFrom).not.toContain(SECOND_MESSAGE)

  await claude.allClosed()
})

it('resumes from the app’s copy when the warm session’s `claude` exited while idle', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'], {
    exitAfter: 2,
  })

  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))

  await expect.poll(() => claude.reports()[0]?.ended).toBe('exited')

  const third = await claude.reply(THIRD_PROMPT, recordedIn(second))

  expect(textOf(third)).toBe(RESUMED_REPLY.text)
  expect(third.at(-1)).toMatchObject({status: 'complete'})

  await claude.allClosed()
  const [, resumed] = claude.reports()

  expect(resumed?.args).toContain(`--resume=${SESSION_ID}`)
  expect(resumed?.prompts).toEqual([THIRD_PROMPT])
})

it('writes the transcript back when resuming from the store fails', async () => {
  const claude = await setUp(
    ['warm.ndjson', 'resumed.ndjson', 'resumed.ndjson'],
    {refuseStore: true, ...RESUMED_FROM_DISK}
  )

  const session = await warmThread(claude)
  const messageId = crypto.randomUUID()

  const third = await claude.reply(THIRD_PROMPT, session, {messageId})

  expect(textOf(third)).toBe(RESUMED_REPLY.text)
  expect(third.at(-1)).toMatchObject({status: 'complete'})
  expect(
    claude.store
      .entriesOf(claude.projectKey, SESSION_ID)
      .map(entry => entry.uuid)
  ).toContain(messageId)

  await claude.allClosed()
  const [, refused, fallback] = claude.reports()

  expect(refused?.ended).toBe('refused')
  expect(fallback?.configDir).toBe(claude.configDir)
  expect(fallback?.resumedFrom).toEqual(
    expect.arrayContaining([FIRST_MESSAGE, SECOND_MESSAGE])
  )
})

it('keeps the files beside a session and puts them back when it resumes', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'], {
    toolResult: 'toolu_1.txt',
  })

  const session = await warmThread(claude)

  expect([
    ...claude.store.filesOf(claude.projectKey, SESSION_ID).keys(),
  ]).toEqual(['tool-results/toolu_1.txt'])

  await claude.reply(THIRD_PROMPT, session)
  await claude.allClosed()

  expect(claude.reports()[1]?.toolResults).toEqual(['toolu_1.txt'])
})

it('fails the Reply when the app can’t save its files, and closes its `claude`', async () => {
  const claude = await setUp(
    ['warm.ndjson'],
    {toolResult: 'toolu_1.txt'},
    fakeStore({'save-files': 'database or disk is full'})
  )

  const events = await claude.reply(FIRST_PROMPT)

  expect(events.map(event => event.type)).not.toContain('REPLY_RECORDED')
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {code: 'disk-full'},
  })
  await expect.poll(() => claude.reports()[0]?.inputClosed).toBe(true)
})

function firstReplyDeltas() {
  return FIRST_REPLY.textDeltas.map(delta =>
    expect.objectContaining({type: 'TEXT_DELTA', delta})
  )
}

it('sends no Context window when `claude` reports one of 0', async () => {
  const claude = await setUp([
    withUsage('warm.ndjson', [{[MODEL]: {contextWindow: 0}}]),
  ])

  const events = await claude.reply(FIRST_PROMPT)

  expect(events.at(-1)).toStrictEqual({
    treeId: expect.any(String),
    replyId: expect.any(String),
    type: 'RUN_FINISHED',
    status: 'complete',
  })
  await claude.allClosed()
})

function streamed(event: SDKPartialAssistantMessage['event']): RecordedLine {
  return {
    kind: 'out',
    message: {
      type: 'stream_event',
      event,
      session_id: SESSION_ID,
      parent_tool_use_id: null,
      uuid: crypto.randomUUID(),
    },
  }
}

function cutOff(texts: string[], fromBlock: number): RecordedLine[] {
  const start = readRecording('warm.ndjson').find(
    line =>
      line.kind === 'out' &&
      JSON.stringify(line.message).includes('"message_start"')
  )

  if (!start) throw new Error('The recording has no message_start')

  const blocks = texts.flatMap((text, index) => [
    streamed({
      type: 'content_block_start',
      index,
      content_block: {type: 'text', text: '', citations: null},
    }),
    streamed({
      type: 'content_block_delta',
      index,
      delta: {type: 'text_delta', text},
    }),
    streamed({type: 'content_block_stop', index}),
  ])

  return [
    start,
    ...blocks,
    {
      kind: 'out',
      message: {
        type: 'stream_event',
        event: {type: 'message_stop'},
        abandoned_blocks: {
          api_message_id: 'msg_cut',
          from_block_index: fromBlock,
        },
        session_id: SESSION_ID,
        parent_tool_use_id: null,
        uuid: crypto.randomUUID(),
      },
    },
    ...[1, 2].map(attempt => retried(attempt, null, 'unknown')),
  ]
}

function retried(
  attempt: number,
  status: number | null,
  error: SDKAssistantMessageError
): RecordedLine {
  return {
    kind: 'out',
    message: {
      type: 'system',
      subtype: 'api_retry',
      attempt,
      max_retries: 300,
      retry_delay_ms: 523,
      error_status: status,
      error,
      session_id: SESSION_ID,
      uuid: crypto.randomUUID(),
    },
  }
}

function beforeFirstMessage(added: RecordedLine[]) {
  return edited('warm.ndjson', lines => {
    const start = lines.findIndex(
      line =>
        line.kind === 'out' &&
        JSON.stringify(line.message).includes('"message_start"')
    )

    return [...lines.slice(0, start), ...added, ...lines.slice(start)]
  })
}

function textAndReconnects(events: Streamed[]) {
  return replyEvents(events).flatMap(event =>
    ['TEXT_DELTA', 'TEXT_REPLACE', 'RECONNECTING'].includes(event.type)
      ? [event]
      : []
  )
}

it('starts claude for a Reply with the retry watchdog on, and its wait at a usage limit capped', async () => {
  const claude = await setUp(['warm.ndjson'])

  await claude.reply(FIRST_PROMPT)

  expect(claude.environments).toEqual([
    expect.objectContaining({
      CLAUDE_CODE_RETRY_WATCHDOG: '1',
      CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS: '1',
    }),
  ])

  await claude.allClosed()
})

it('names the app’s developer folder to a claude that starts on a Mac with no developer tools, and to none that starts on a Mac with them', async () => {
  const claude = await setUp(['warm.ndjson', 'warm.ndjson'])

  await claude.reply(FIRST_PROMPT)
  await claude.allClosed()
  claude.developerTools.present = false
  await claude.reply(FIRST_PROMPT)

  expect(claude.environments.map(env => env.DEVELOPER_DIR)).toEqual([
    undefined,
    claude.vendorProgram.developerDir,
  ])
  expect(
    claude.environments.flatMap(env =>
      Object.keys(env).filter(name => name.startsWith('GIT_'))
    )
  ).toEqual([])

  await claude.allClosed()
})

it('puts the folder of the app’s bubblewrap and socat first and its own git last on the PATH of a Reply’s claude and a one-shot’s, names none of git’s own folders, and names the app’s developer folder to both on a Mac with no developer tools', async () => {
  const claude = await setUp(['warm.ndjson', 'warm.ndjson'], noRecordingOf(1))
  claude.developerTools.present = false

  const last = [
    claude.vendorProgram.helpers.folder,
    process.env.PATH ?? '',
    claude.vendorProgram.gitFolder,
  ].join(path.delimiter)

  await claude.reply(FIRST_PROMPT)
  await claude.driver.runOneShot(
    {model: 'haiku', prompt: FIRST_PROMPT, vendorProgram: claude.vendorProgram},
    new AbortController().signal
  )

  expect(claude.environments.map(env => env.PATH)).toEqual([last])
  expect(claude.queried.map(options => options.env?.PATH)).toEqual([last, last])
  expect(claude.environments.map(env => env.DEVELOPER_DIR)).toEqual([
    claude.vendorProgram.developerDir,
  ])
  expect(claude.queried.map(options => options.env?.DEVELOPER_DIR)).toEqual([
    claude.vendorProgram.developerDir,
    claude.vendorProgram.developerDir,
  ])
  expect(
    claude.environments.flatMap(env =>
      Object.keys(env).filter(name => name.startsWith('GIT_'))
    )
  ).toEqual([])

  await claude.allClosed()
})

it('gives claude the PowerShell tool on Windows', async () => {
  const claude = await setUp(
    ['warm.ndjson'],
    RECORDED_ON_A_MAC,
    fakeStore(),
    'win32'
  )

  await claude.reply(FIRST_PROMPT)
  const [report] = claude.reports()

  const tools = report?.args
    .find(arg => arg.startsWith('--tools='))
    ?.slice('--tools='.length)
    .split(',')

  expect(tools).toContain('PowerShell')

  await claude.allClosed()
})

it('gives a Reply’s claude and a one-shot’s none of git’s login settings, on any platform', async () => {
  const prompts: Record<string, (string | undefined)[][]> = {}

  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    const claude = await setUp(
      ['warm.ndjson', 'warm.ndjson'],
      {
        skip: [
          ...noRecordingOf(1).skip,
          ...(platform === 'win32' ? RECORDED_ON_A_MAC.skip : []),
        ],
      },
      fakeStore(),
      platform
    )

    await claude.reply(FIRST_PROMPT)
    await claude.driver.runOneShot(
      {
        model: 'haiku',
        prompt: FIRST_PROMPT,
        vendorProgram: claude.vendorProgram,
      },
      new AbortController().signal
    )

    prompts[platform] = [
      ...claude.environments,
      ...claude.queried.map(options => options.env),
    ].map(env => [env?.GCM_INTERACTIVE, env?.GIT_TERMINAL_PROMPT])
    await claude.allClosed()
  }

  const none = [undefined, undefined]

  expect(prompts).toEqual({
    linux: [none, none, none],
    darwin: [none, none, none],
    win32: [none, none, none],
  })
})

it('names the app’s developer folder to the claude that lists the Models on a Mac with no developer tools', async () => {
  const claude = await setUp([listedOnly()], noRecordingOf(0))
  claude.developerTools.present = false

  await claude.driver.listModels(claude.vendorProgram)
  const [reader] = claude.reports()

  expect(reader?.developerDir).toBe(claude.vendorProgram.developerDir)
})

it('reports each retry, and shows once the message Claude starts over after cutting it off', async () => {
  const claude = await setUp([beforeFirstMessage(cutOff(['TE'], 0))])

  const events = await claude.reply(FIRST_PROMPT)

  expect(textAndReconnects(events)).toEqual([
    expect.objectContaining({type: 'TEXT_DELTA', delta: 'TE'}),
    expect.objectContaining({type: 'RECONNECTING', busy: false}),
    expect.objectContaining({type: 'RECONNECTING', busy: false}),
    expect.objectContaining({type: 'TEXT_REPLACE', text: ''}),
    ...firstReplyDeltas(),
  ])
  expect(textOf(events)).toBe(FIRST_REPLY.text)

  await claude.reply(SECOND_PROMPT, recordedIn(events))
  await claude.allClosed()
})

it('reports a retry of a 429 or a 529 as busy, and one of a 500 as reconnecting', async () => {
  const claude = await setUp([
    beforeFirstMessage([
      retried(1, 429, 'rate_limit'),
      retried(2, 529, 'overloaded'),
      retried(3, 500, 'server_error'),
    ]),
  ])

  const events = await claude.reply(FIRST_PROMPT)

  expect(
    replyEvents(events).flatMap(event =>
      event.type === 'RECONNECTING' ? [event.busy] : []
    )
  ).toEqual([true, true, false])

  await claude.reply(SECOND_PROMPT, recordedIn(events))
  await claude.allClosed()
})

it('keeps the blocks of a cut-off message that come before the first one Claude threw away', async () => {
  const claude = await setUp([beforeFirstMessage(cutOff(['Kept. ', 'TE'], 1))])

  const events = await claude.reply(FIRST_PROMPT)

  expect(textOf(events)).toBe(`Kept. ${FIRST_REPLY.text}`)

  await claude.reply(SECOND_PROMPT, recordedIn(events))
  await claude.allClosed()
})

function leadIn() {
  return [
    streamed({
      type: 'content_block_start',
      index: 0,
      content_block: {type: 'text', text: '', citations: null},
    }),
    streamed({
      type: 'content_block_delta',
      index: 0,
      delta: {type: 'text_delta', text: 'Let me write.'},
    }),
    streamed({type: 'content_block_stop', index: 0}),
  ]
}

function withLeadIn(message: RecordedLine[]) {
  return message.map(line =>
    isOut(line, '"index":0')
      ? RecordedLineSchema.parse(
          JSON.parse(JSON.stringify(line).replace('"index":0', '"index":1'))
        )
      : line
  )
}

function toolCallCutOff(stop: RecordedLine[], resentInFull = false) {
  return edited('tools.ndjson', lines => {
    const start = lines.findIndex(line => isOut(line, '"message_start"'))
    const end = lines.findIndex(line => isOut(line, '"message_stop"'))
    const startLine = lines[start]

    if (!startLine) throw new Error('The recording has no message_start')

    const first = lines.slice(start + 1, end + 1)

    return [
      ...lines.slice(0, start),
      startLine,
      ...leadIn(),
      streamed({
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'tool_use',
          id: 'toolu_cut',
          name: 'Write',
          input: {},
        },
      }),
      streamed({
        type: 'content_block_delta',
        index: 1,
        delta: {type: 'input_json_delta', partial_json: '{"file_pa'},
      }),
      ...stop,
      startLine,
      ...(resentInFull ? [...leadIn(), ...withLeadIn(first)] : first),
      ...lines.slice(end + 1),
    ]
  })
}

const SHOWN_AFTER_CUT_TOOL_CALL = [
  {type: 'text', text: 'Let me write.'},
  expect.objectContaining({
    type: 'tool-call',
    toolName: 'Write',
    result: expect.objectContaining({isError: false}),
  }),
  expect.objectContaining({type: 'tool-call', toolName: 'Bash'}),
  {type: 'text', text: TOOLS_REPLY.text},
]

it('takes back a tool call Claude threw away, and shows the text before it once', async () => {
  const claude = await setUp([
    toolCallCutOff([
      {
        kind: 'out',
        message: {
          type: 'stream_event',
          event: {type: 'message_stop'},
          abandoned_blocks: {api_message_id: 'msg_cut', from_block_index: 1},
          session_id: SESSION_ID,
          parent_tool_use_id: null,
          uuid: crypto.randomUUID(),
        },
      },
    ]),
  ])

  const events = await claude.reply('Write notes.txt, then cat it.')

  expect(shown(events).content).toEqual(SHOWN_AFTER_CUT_TOOL_CALL)
})

it('takes back a tool call and the text before it when its message never stopped and is sent again in full', async () => {
  const claude = await setUp([toolCallCutOff([], true)])

  const events = await claude.reply('Write notes.txt, then cat it.')

  expect(shown(events).content).toEqual(SHOWN_AFTER_CUT_TOOL_CALL)
})

it('shows thinking as it streams, and never as part of the Reply', async () => {
  const thinking = edited('warm.ndjson', lines => {
    const start = lines.findIndex(
      line =>
        line.kind === 'out' &&
        JSON.stringify(line.message).includes('"content_block_start"')
    )

    return [
      ...lines.slice(0, start),
      streamed({
        type: 'content_block_start',
        index: 0,
        content_block: {type: 'thinking', thinking: '', signature: ''},
      }),
      streamed({
        type: 'content_block_delta',
        index: 0,
        delta: {
          type: 'thinking_delta',
          thinking: 'One word, then.',
          estimated_tokens: null,
        },
      }),
      streamed({type: 'content_block_stop', index: 0}),
      ...lines.slice(start),
    ]
  })

  const claude = await setUp([thinking])

  const events = await claude.reply(FIRST_PROMPT)

  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'REASONING_DELTA',
      delta: 'One word, then.',
    })
  )
  expect(textOf(events)).toBe(FIRST_REPLY.text)

  await claude.reply(SECOND_PROMPT, recordedIn(events))
  await claude.allClosed()
})

function compactionsIn(events: Streamed[]) {
  return events.filter(event => event.type === 'CONTEXT_COMPACTED')
}

async function compactingThread(recording: string) {
  const claude = await setUp([recording], COMPACTED_EARLY)
  const first = await claude.reply('My code word is TEAL.')

  const failedCompacting = await claude.reply(
    'My ship is PELICAN.',
    recordedIn(first)
  )

  const replyId = crypto.randomUUID()

  const compacting = await claude.reply(
    'Reply with the single word OTTER.',
    recordedIn(failedCompacting),
    {replyId}
  )

  await claude.allClosed()

  return {first, failedCompacting, compacting, replyId}
}

it('reports a compaction Claude made inside a Reply, with the session and its boundary entry, and none for one that failed', async () => {
  const {first, failedCompacting, compacting, replyId} =
    await compactingThread('compacted.ndjson')

  expect(compactionsIn(compacting)).toEqual([
    expect.objectContaining({
      replyId,
      sessionId: COMPACTING_REPLY.sessionId,
      boundaryId: COMPACTING_REPLY.boundaryIds[0],
    }),
  ])
  expect(textOf(compacting)).toBe(COMPACTING_REPLY.text)
  expect(compactionsIn([...first, ...failedCompacting])).toEqual([])
})

function endedAs(
  terminalReason: string,
  rateLimit?: {status: string; resetsAt?: number}
) {
  return edited('warm.ndjson', lines =>
    lines.map(line => {
      if (line.kind !== 'out') return line

      if (rateLimit && line.message.type === 'rate_limit_event') {
        return {...line, message: {...line.message, rate_limit_info: rateLimit}}
      }

      return line.message.type === 'result'
        ? {
            ...line,
            message: {
              ...line.message,
              is_error: true,
              result: 'Prompt is too long',
              terminal_reason: terminalReason,
            },
          }
        : line
    })
  )
}

it('keeps a limit Claude rejected the turn for a reached limit, with no reset time', async () => {
  const claude = await setUp([endedAs('blocking_limit', {status: 'rejected'})])

  const events = await claude.reply(FIRST_PROMPT)

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'limit-reached', message: 'Prompt is too long'},
  })
  await claude.allClosed()
})

const REWORDED = 'Reworded by the vendor'

function failedAfter(
  added: RecordedLine[],
  result: Partial<
    Pick<SDKResultSuccess, 'terminal_reason' | 'api_error_status'>
  >
) {
  return edited('warm.ndjson', lines =>
    lines.flatMap(line =>
      line.kind === 'out' && line.message.type === 'result'
        ? [
            ...added,
            {
              ...line,
              message: {
                ...line.message,
                is_error: true,
                result: REWORDED,
                terminal_reason: 'api_error',
                ...result,
              },
            },
          ]
        : [line]
    )
  )
}

function apiErrorMessage(error: SDKAssistantMessageError): RecordedLine {
  return {
    kind: 'out',
    message: {
      type: 'assistant',
      message: {
        model: '<synthetic>',
        role: 'assistant',
        content: [{type: 'text', text: REWORDED}],
      },
      parent_tool_use_id: null,
      error,
      session_id: SESSION_ID,
      uuid: crypto.randomUUID(),
    },
  }
}

function compactionStatus(result: 'success' | 'failed'): RecordedLine {
  return {
    kind: 'out',
    message: {
      type: 'system',
      subtype: 'status',
      status: null,
      compact_result: result,
      session_id: SESSION_ID,
      uuid: crypto.randomUUID(),
    },
  }
}

it.each([
  [null, 'connection-lost'],
  [500, 'provider-error'],
] as const)(
  'fails a Reply whose last retry had no status and its result %s as %s',
  async (resultStatus, code) => {
    const claude = await setUp([
      failedAfter(
        [
          retried(1, 500, 'server_error'),
          retried(2, null, 'unknown'),
          apiErrorMessage('server_error'),
        ],
        {api_error_status: resultStatus}
      ),
    ])

    const events = await claude.reply(FIRST_PROMPT)

    expect(events.at(-1)).toMatchObject({
      status: 'failed',
      failure: {code, message: REWORDED},
    })
    await claude.allClosed()
  }
)

it.each([
  ['failed', 'connection-lost', 'failed'],
  ['went through', 'too-long', 'success'],
] as const)(
  'fails a blocked Reply whose last Compaction %s as %s',
  async (_, code, result) => {
    const claude = await setUp([
      failedAfter(
        [
          compactionStatus(result === 'failed' ? 'success' : 'failed'),
          compactionStatus(result),
          apiErrorMessage('invalid_request'),
        ],
        {terminal_reason: 'blocking_limit', api_error_status: null}
      ),
    ])

    const events = await claude.reply(FIRST_PROMPT)

    expect(events.at(-1)).toMatchObject({
      status: 'failed',
      failure: {code, message: REWORDED},
    })
    await claude.allClosed()
  }
)

it('names a credit balance too low a reached limit, with no reset time', async () => {
  const claude = await setUp([
    failedAfter([apiErrorMessage('billing_error')], {api_error_status: 400}),
  ])

  const events = await claude.reply(FIRST_PROMPT)

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'limit-reached', message: REWORDED},
  })
  expect(events.at(-1)).not.toHaveProperty('failure.resetsAt')
  await claude.allClosed()
})

const LIMIT_RESETS = 1_797_429_559

const LIMIT_REFUSAL: RecordedLine[] = [
  {
    kind: 'out',
    message: {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'rejected',
        resetsAt: LIMIT_RESETS,
        rateLimitType: 'five_hour',
        overageStatus: 'rejected',
        isUsingOverage: false,
      },
      session_id: SESSION_ID,
      uuid: crypto.randomUUID(),
    },
  },
  apiErrorMessage('rate_limit'),
]

function refusedAtLimit() {
  return edited('warm.ndjson', lines => {
    const result = lines.findIndex(
      line => line.kind === 'out' && line.message.type === 'result'
    )

    return lines.flatMap((line, index) => {
      if (index > result || line.kind !== 'out') return [line]

      if (index === result) {
        return [
          ...LIMIT_REFUSAL,
          {
            ...line,
            message: {
              ...line.message,
              is_error: true,
              result: REWORDED,
              terminal_reason: 'api_error',
              api_error_status: 429,
            },
          },
        ]
      }

      return ['stream_event', 'assistant', 'rate_limit_event'].includes(
        line.message.type
      )
        ? []
        : [line]
    })
  })
}

it('fails a Reply refused at a usage limit as limit-reached at its reset, and reports that window full until then', async () => {
  const claude = await setUp([refusedAtLimit()])
  const reports: UsageReport[] = []
  claude.driver.onUsage(report => reports.push(report))
  const resetsAt = new Date(LIMIT_RESETS * 1000).toISOString()

  const events = await claude.reply(FIRST_PROMPT)

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'limit-reached', message: REWORDED, resetsAt},
  })
  expect(reports).toEqual([
    {
      windows: [
        {
          id: 'five_hour',
          minutes: 300,
          model: null,
          usedPercent: 100,
          resetsAt,
        },
      ],
      partial: true,
      onCredits: false,
      readable: true,
    },
  ])
  await claude.allClosed()
})

function refusedAfterToolCalls() {
  return edited('tools.ndjson', lines => {
    const lastToolResult = lines.findLastIndex(
      line => line.kind === 'out' && line.message.type === 'user'
    )

    return lines.flatMap((line, index) => {
      if (index <= lastToolResult || line.kind !== 'out') return [line]

      if (line.message.type === 'result') {
        return [
          ...LIMIT_REFUSAL,
          {
            ...line,
            message: {
              ...line.message,
              is_error: true,
              result: REWORDED,
              terminal_reason: 'api_error',
              api_error_status: 429,
            },
          },
        ]
      }

      return ['stream_event', 'assistant'].includes(line.message.type)
        ? []
        : [line]
    })
  })
}

it('fails a Reply refused at a usage limit on the request after its tool calls as limit-reached at its reset', async () => {
  const claude = await setUp([refusedAfterToolCalls()])
  const resetsAt = new Date(LIMIT_RESETS * 1000).toISOString()

  const events = await claude.reply('Write notes.txt, then cat it.')

  expect(shown(events).content).toEqual([
    expect.objectContaining({toolName: 'Write'}),
    expect.objectContaining({toolName: 'Bash'}),
  ])
  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'limit-reached', message: REWORDED, resetsAt},
  })
  await claude.allClosed()
})

it('fails the Reply as a crash when `claude` exits before its result, keeping the text so far', async () => {
  const crashing = edited('warm.ndjson', lines => {
    const result = lines.findIndex(
      line => line.kind === 'out' && line.message.type === 'result'
    )

    return lines.toSpliced(result, 1)
  })

  const claude = await setUp([crashing], {exitAfter: 1})

  const messageId = crypto.randomUUID()

  const events = await claude.reply(FIRST_PROMPT, null, {messageId})

  expect(textOf(events)).toBe(FIRST_REPLY.text)
  expect(events.map(event => event.type)).not.toContain('REPLY_RECORDED')
  expect(
    claude.store
      .entriesOf(claude.projectKey, SESSION_ID)
      .map(entry => entry.uuid)
  ).toContain(messageId)
  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {code: 'program-crashed'},
  })
  await claude.allClosed()
  expect(claude.reports()[0]?.ended).toBe('exited')
})

it('saves the Prompt while the Reply streams, so a quit mid-Reply keeps it', async () => {
  const claude = await setUp(['stopped.ndjson'])
  const replyId = crypto.randomUUID()
  const replying = claude.reply(COUNT_PROMPT, null, {replyId})

  try {
    await expect
      .poll(() =>
        claude.store
          .entriesOf(claude.projectKey, STOPPED_SESSION_ID)
          .map(entry => entry.type)
      )
      .toContain('user')
  } finally {
    await claude.driver.stop(replyId)
    await replying
  }
})

it('stores the Prompt in the app’s copy of the session under the id main gave it', async () => {
  const claude = await setUp(['warm.ndjson'])
  const messageId = crypto.randomUUID()

  await claude.reply(FIRST_PROMPT, null, {messageId})

  expect(
    claude.store
      .entriesOf(claude.projectKey, SESSION_ID)
      .flatMap(entry => (entry.type === 'user' ? [entry.uuid] : []))
  ).toEqual([messageId])
})

it('sends a Prompt that starts with a claude command marked to be delivered as written', async () => {
  const claude = await setUp(['warm.ndjson'])

  await claude.reply('/compact')

  expect(claude.reports()[0]).toMatchObject({
    prompts: ['/compact'],
    clientComposed: [true],
  })
})

it('ends a Reply stopped before its claude is heard at once, closing that claude, and the next Reply works in a new one', async () => {
  const claude = await setUp(['warm.ndjson', 'warm.ndjson'], {
    silentFrom: {run: 0, prompt: 0},
  })

  const replyId = crypto.randomUUID()

  const stopping = claude.reply(FIRST_PROMPT, null, {replyId})
  await expect.poll(() => claude.reports()[0]?.prompts).toEqual([FIRST_PROMPT])
  await claude.driver.stop(replyId)
  const stopped = await stopping

  expect(stopped.map(event => event.type)).toEqual([
    'RUN_STARTED',
    'RUN_FINISHED',
  ])
  expect(stopped.at(-1)).toMatchObject({status: 'stopped'})
  expect(claude.closedThroughSdk()).toBe(1)

  const next = await claude.reply(FIRST_PROMPT)

  expect(textOf(next)).toBe(FIRST_REPLY.text)
  await expect.poll(() => claude.reports()[0]?.ended).toBe('input-closed')
  await claude.allClosed()
  expect(claude.reports()).toHaveLength(2)
})

it('interrupts and closes a warm claude stopped before it is heard, and the Thread goes on from the Reply above in a new one', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'], {
    silentFrom: {run: 0, prompt: 2},
  })

  const first = await claude.reply(FIRST_PROMPT)

  const session = recordedIn(
    await claude.reply(SECOND_PROMPT, recordedIn(first))
  )

  const replyId = crypto.randomUUID()

  const stopping = claude.reply(THIRD_PROMPT, session, {replyId})
  await expect.poll(() => claude.reports()[0]?.prompts).toHaveLength(3)
  await claude.driver.stop(replyId)

  expect((await stopping).at(-1)).toMatchObject({status: 'stopped'})
  expect(claude.closedThroughSdk()).toBe(1)
  await expect
    .poll(() => claude.reports()[0]?.silentRequests)
    .toContain('interrupt')

  const next = await claude.reply(THIRD_PROMPT, session)

  expect(textOf(next)).toBe(RESUMED_REPLY.text)
  await claude.allClosed()
  const [stalled, resumed] = claude.reports()

  expect(stalled?.ended).toBe('input-closed')
  expect(resumed?.args).toContain(`--resume=${SESSION_ID}`)
})

it('ends a Reply stopped while it waits for a stalled claude to close at once, starting no claude, and the next Reply resumes once it has closed', async () => {
  const hold = path.join(folder('uz-claude-hold-'), 'go')

  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'], {
    silentFrom: {run: 0, prompt: 1},
    holdExit: hold,
  })

  cleanUps.push(async () => fs.writeFileSync(hold, ''))

  const session = recordedIn(await claude.reply(FIRST_PROMPT))
  const stalledId = crypto.randomUUID()
  const stalling = claude.reply(SECOND_PROMPT, session, {replyId: stalledId})
  await expect.poll(() => claude.reports()[0]?.prompts).toHaveLength(2)
  await claude.driver.stop(stalledId)

  expect((await stalling).at(-1)).toMatchObject({status: 'stopped'})
  expect(claude.closedThroughSdk()).toBe(1)

  const waitingId = crypto.randomUUID()
  const waiting = claude.reply(SECOND_PROMPT, session, {replyId: waitingId})
  await expect.poll(() => claude.reports()[0]?.inputClosed).toBe(true)
  await claude.driver.stop(waitingId)

  const stopped = await Promise.race([
    waiting,
    new Promise<null>(resolve => {
      setTimeout(resolve, 0, null)
    }),
  ])

  expect(stopped?.map(event => event.type)).toEqual([
    'RUN_STARTED',
    'RUN_FINISHED',
  ])
  expect(stopped?.at(-1)).toMatchObject({status: 'stopped'})

  fs.writeFileSync(hold, '')
  await expect.poll(() => claude.reports()[0]?.ended).toBe('input-closed')

  const next = await claude.reply(THIRD_PROMPT, session)

  expect(next.at(-1)).toMatchObject({status: 'complete'})
  await claude.allClosed()
  const [, resumed] = claude.reports()

  expect(resumed?.args).toContain(`--resume=${SESSION_ID}`)
  expect(resumed?.runningAtStart).toEqual([])
})

it('fails a Reply as connection-lost when a warm claude says nothing in time, though the Prompt before it was still completing, and interrupts and closes that claude', async () => {
  const claude = await setUp(['compacted.ndjson'], {
    silentFrom: {run: 0, prompt: 1},
    ...COMPACTED_EARLY,
  })

  const first = await claude.reply('My code word is TEAL.')
  const failing = claude.reply('My ship is PELICAN.', recordedIn(first))
  await expect.poll(() => claude.reports()[0]?.prompts).toHaveLength(2)
  claude.passSilence()

  expect((await failing).at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'connection-lost'},
  })
  expect(claude.closedThroughSdk()).toBe(1)
  await expect
    .poll(() => claude.reports()[0]?.silentRequests)
    .toContain('interrupt')
  await claude.allClosed()
})

it('ends a Reply asked to stop before its claude starts, starting none, and the next Reply works', async () => {
  const claude = await setUp(['warm.ndjson'])

  const stopped = await claude.reply(FIRST_PROMPT, null, {stopAfterDeltas: 0})

  expect(stopped.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'stopped',
  })

  const next = await claude.reply(FIRST_PROMPT)

  expect(textOf(next)).toBe(FIRST_REPLY.text)
  await claude.allClosed()
})

it('fails a Reply as connection-lost when its claude says nothing in time, closing that claude, and a Retry works in a new one', async () => {
  const claude = await setUp(['warm.ndjson', 'warm.ndjson'], {
    silentFrom: {run: 0, prompt: 0},
  })

  const failing = claude.reply(FIRST_PROMPT)
  await expect.poll(() => claude.reports()[0]?.prompts).toEqual([FIRST_PROMPT])
  claude.passSilence()
  const failed = await failing

  expect(failed.map(event => event.type)).toEqual([
    'RUN_STARTED',
    'RUN_FINISHED',
  ])
  expect(failed.at(-1)).toMatchObject({
    status: 'failed',
    failure: {code: 'connection-lost'},
  })
  expect(claude.closedThroughSdk()).toBe(1)

  const retry = await claude.reply(FIRST_PROMPT)

  expect(textOf(retry)).toBe(FIRST_REPLY.text)
  await expect.poll(() => claude.reports()[0]?.ended).toBe('input-closed')
  await claude.allClosed()
  expect(claude.reports()).toHaveLength(2)
})

it('never gives up on a claude once it is heard, however long it then takes', async () => {
  const held = path.join(folder('uz-held-'), 'go')
  const claude = await setUp(['warm.ndjson'], {holdAfterFirstDelta: held})

  const messageId = crypto.randomUUID()

  const replying = claude.reply(FIRST_PROMPT, null, {messageId})

  // `claude` stores the Prompt only after its `init`.
  await expect
    .poll(() =>
      claude.store
        .entriesOf(claude.projectKey, SESSION_ID)
        .map(entry => entry.uuid)
    )
    .toContain(messageId)
  claude.passSilence()
  fs.writeFileSync(held, '')
  const events = await replying

  expect(textOf(events)).toBe(FIRST_REPLY.text)
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('stops a Reply where it is, records it, and continues the Thread warm from it', async () => {
  const claude = await setUp([
    withUsage('stopped.ndjson', [{}, {[MODEL]: {contextWindow: 200_000}}]),
  ])

  const stopped = await claude.reply(COUNT_PROMPT, null, {
    stopAfterDeltas: STOPPED_REPLY.streamedBeforeInterrupt,
  })

  expect(textOf(stopped)).toBe(STOPPED_REPLY.text)
  expect(stopped.slice(-2)).toStrictEqual([
    expect.objectContaining({
      type: 'REPLY_RECORDED',
      model: MODEL,
      session: {sessionId: STOPPED_SESSION_ID, messageId: STOPPED_MESSAGE},
    }),
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'RUN_FINISHED',
      status: 'stopped',
    },
  ])
  expect(
    claude.store
      .entriesOf(claude.projectKey, STOPPED_SESSION_ID)
      .map(entry => entry.uuid)
  ).toContain(STOPPED_MESSAGE)

  const asked = await claude.reply(ASK_PROMPT, recordedIn(stopped))

  expect(textOf(asked)).toBe(ASKED_REPLY.text)
  expect(recordedIn(asked)).toEqual({
    sessionId: STOPPED_SESSION_ID,
    messageId: ASKED_MESSAGE,
  })
  expect(shown(asked).contextSize).toBe(757)
  expect(asked.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'complete',
    contextWindow: 200_000,
  })

  await claude.allClosed()
  const [report] = claude.reports()

  expect(claude.reports()).toHaveLength(1)
  expect(report?.prompts).toEqual([COUNT_PROMPT, ASK_PROMPT])
  expect(report?.ended).toBe('input-closed')
})

it('rewinds a cold session to an earlier Reply and goes on from there, in the same session', async () => {
  const claude = await setUp(['rewound-warm.ndjson', 'rewound.ndjson'])

  const first = await claude.reply(FIRST_PROMPT)
  await claude.reply(SECOND_PROMPT, recordedIn(first))
  await claude.allClosed()
  fs.rmSync(path.join(claude.configDir, 'projects'), {
    recursive: true,
    force: true,
  })

  const rewound = await claude.reply(FORK_PROMPT, {
    ...recordedIn(first),
    type: 'rewind',
  })

  expect(textOf(rewound)).toBe(REWOUND_REPLY.text)
  expect(recordedIn(rewound)).toEqual({
    sessionId: REWOUND_SESSION_ID,
    messageId: REWOUND_MESSAGE,
  })

  await claude.allClosed()
  const [, rewind] = claude.reports()

  expect(rewind?.args).toEqual(
    expect.arrayContaining([
      `--resume=${REWOUND_SESSION_ID}`,
      `--resume-session-at=${TEAL_MESSAGE}`,
    ])
  )
  expect(rewind?.args).not.toContain('--fork-session')
  expect(rewind?.resumedFrom).toEqual(
    expect.arrayContaining([TEAL_MESSAGE, OTTER_MESSAGE])
  )
  expect(rewind?.prompts).toEqual([FORK_PROMPT])
})

it('never rewinds in the warm session standing there: it closes, and a new `claude` resumes the cut session', async () => {
  const claude = await setUp(['rewound-warm.ndjson', 'rewound.ndjson'])

  const first = await claude.reply(FIRST_PROMPT)

  const rewound = await claude.reply(FORK_PROMPT, {
    ...recordedIn(first),
    type: 'rewind',
  })

  expect(textOf(rewound)).toBe(REWOUND_REPLY.text)
  expect(recordedIn(rewound).sessionId).toBe(REWOUND_SESSION_ID)
  await expect.poll(() => claude.reports()[0]?.ended).not.toBeNull()

  await claude.allClosed()
  const [warm, rewind] = claude.reports()

  expect(warm?.prompts).toEqual([FIRST_PROMPT])
  expect(rewind?.args).toContain(`--resume-session-at=${TEAL_MESSAGE}`)
  expect(rewind?.prompts).toEqual([FORK_PROMPT])
})

it('cuts a Retry’s session after the Prompt of the Reply cut short, which `claude` resumes at', async () => {
  const claude = await setUp(['rewound-warm.ndjson', 'rewound.ndjson'])

  const first = await claude.reply(FIRST_PROMPT)
  const keepThrough = crypto.randomUUID()
  await claude.reply(SECOND_PROMPT, recordedIn(first), {messageId: keepThrough})
  await claude.allClosed()

  await claude.reply(FORK_PROMPT, {
    ...recordedIn(first),
    type: 'cut',
    keepThrough,
    dropFrom: null,
  })

  await claude.allClosed()
  const [, retry] = claude.reports()

  expect(retry?.args).toEqual(
    expect.arrayContaining([
      `--resume=${REWOUND_SESSION_ID}`,
      `--resume-session-at=${keepThrough}`,
    ])
  )
  expect(retry?.args).not.toContain('--fork-session')
  expect(retry?.prompts).toEqual([FORK_PROMPT])
})

const UUID = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/g

function warmThrice() {
  return edited('warm.ndjson', lines => {
    const second = lines.findLastIndex(
      line => line.kind === 'in' && line.message.type === 'user'
    )

    const end = lines.findIndex(line => line.kind === 'end')

    const repeated = lines
      .slice(second, end)
      .map(line =>
        RecordedLineSchema.parse(
          JSON.parse(
            JSON.stringify(line).replaceAll(UUID, uuid =>
              uuid === SESSION_ID ? uuid : again(uuid)
            )
          )
        )
      )

    return lines.toSpliced(end, 0, ...repeated)
  })
}

async function threeReplies(claude: Awaited<ReturnType<typeof setUp>>) {
  const first = await claude.reply(FIRST_PROMPT)
  const messageId = crypto.randomUUID()

  const second = await claude.reply(SECOND_PROMPT, recordedIn(first), {
    messageId,
  })

  await claude.reply(THIRD_PROMPT, recordedIn(second))

  return {
    first: recordedIn(first),
    deleted: {sessionId: recordedIn(second).sessionId, messageId},
  }
}

it('leaves deleted Turns for the next Prompt, which resumes at the Reply it answers, so the AI’s context lacks them', async () => {
  const claude = await setUp([warmThrice(), 'resumed.ndjson'])
  const {first, deleted} = await threeReplies(claude)

  const cut = {
    ...first,
    type: 'cut' as const,
    keepThrough: first.messageId,
    dropFrom: deleted.messageId,
  }

  await expect(
    claude.driver.cutSession({
      session: cut,
      subagentIds: [],
      vendorProgram: {program: null, configDir: claude.configDir},
    })
  ).resolves.toBe(false)

  const next = await claude.reply(FORK_PROMPT, cut)

  expect(next.at(-1)).toMatchObject({status: 'complete'})
  await claude.allClosed()
  const [, resumed] = claude.reports()

  expect(resumed?.args).toContain(`--resume-session-at=${FIRST_MESSAGE}`)
  expect(resumed?.resumedFrom).toEqual(
    expect.arrayContaining([deleted.messageId, SECOND_MESSAGE, THIRD_MESSAGE])
  )
})

it('closes a finished Reply’s warm claude by ending its input, never through the SDK', async () => {
  const claude = await setUp(['warm.ndjson'])

  await claude.reply(FIRST_PROMPT)
  await claude.allClosed()

  expect(claude.closedThroughSdk()).toBe(0)
})

it('waits for the warm `claude` it closes to end before resuming that session at an earlier Reply', async () => {
  const hold = path.join(folder('uz-claude-hold-'), 'go')

  const claude = await setUp([warmThrice(), 'resumed.ndjson'], {
    holdExit: hold,
  })

  cleanUps.push(async () => fs.writeFileSync(hold, ''))

  const {first, deleted} = await threeReplies(claude)
  const askedBefore = claude.store.asked.length

  const next = claude.reply(FORK_PROMPT, {
    ...first,
    type: 'cut',
    keepThrough: first.messageId,
    dropFrom: deleted.messageId,
  })

  await expect.poll(() => claude.reports()[0]?.inputClosed).toBe(true)
  expect(
    claude.store.asked.slice(askedBefore).filter(op => op !== 'append')
  ).toEqual([])
  fs.writeFileSync(hold, '')

  expect((await next).at(-1)).toMatchObject({status: 'complete'})
  await claude.allClosed()
  const [warm, resumed] = claude.reports()

  expect(warm?.prompts).toEqual([FIRST_PROMPT, SECOND_PROMPT, THIRD_PROMPT])
  expect(resumed?.args).toContain(`--resume-session-at=${FIRST_MESSAGE}`)
  expect(resumed?.runningAtStart).toEqual([])
})

it('resumes the session in a new `claude` on the Model a Prompt asks for, closing the warm one on the old Model first', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'])

  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))

  const third = await claude.reply(THIRD_PROMPT, recordedIn(second), {
    model: 'sonnet',
  })

  expect(textOf(third)).toBe(RESUMED_REPLY.text)
  const [warm, resumed] = claude.reports()

  expect(warm?.prompts).toEqual([FIRST_PROMPT, SECOND_PROMPT])
  expect(warm?.ended).toBe('input-closed')
  expect(resumed?.args).toEqual(
    expect.arrayContaining([`--resume=${SESSION_ID}`, '--model=sonnet'])
  )
  expect(resumed?.runningAtStart).toEqual([])
})

const SIGNED_IN_SERVER: McpServerConfig = {
  id: 'remote',
  transport: {type: 'http', url: 'https://mcp.example.com/mcp', headers: {}},
}

it('closes the warm `claude` holding an MCP server once a sign-in to it works, and the next Prompt resumes the session in a new one', async () => {
  const claude = await setUp(
    ['warm.ndjson', 'resumed.ndjson'],
    skipping(
      'The recordings ran with no MCP server: the test checks which `claude` a Reply runs in.',
      ['--mcp-config.mcpServers']
    )
  )

  const mcpServers = [SIGNED_IN_SERVER]
  const first = await claude.reply(FIRST_PROMPT, null, {mcpServers})

  const second = await claude.reply(SECOND_PROMPT, recordedIn(first), {
    mcpServers,
  })

  await claude.driver.mcpSignIn(
    {server: SIGNED_IN_SERVER, vendorProgram: claude.vendorProgram},
    () => undefined,
    new AbortController().signal
  )

  await expect
    .poll(() => claude.reports()[0]?.ended ?? null)
    .toBe('input-closed')

  const third = await claude.reply(THIRD_PROMPT, recordedIn(second), {
    mcpServers,
  })

  expect(textOf(third)).toBe(RESUMED_REPLY.text)
  expect(claude.reports()[1]?.args).toContain(`--resume=${SESSION_ID}`)
})

it('closes the warm `claude` of a session forgotten after a Restore, and the next Prompt resumes the session in a new one', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'])

  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))

  await claude.driver.forgetSessions({
    sessionIds: [SESSION_ID],
    vendorProgram: claude.vendorProgram,
  })

  await expect
    .poll(() => claude.reports()[0]?.ended ?? null)
    .toBe('input-closed')

  const third = await claude.reply(THIRD_PROMPT, recordedIn(second))

  expect(textOf(third)).toBe(RESUMED_REPLY.text)
  expect(claude.reports()[1]?.args).toContain(`--resume=${SESSION_ID}`)
})

it('continues in the warm `claude` on another name for its Model', async () => {
  const claude = await setUp(['warm.ndjson'])
  const changes: Model[][] = []
  claude.driver.onModelsChanged(models => changes.push(models))

  const first = await claude.reply(FIRST_PROMPT, null, {
    model: 'claude-opus-5-5',
  })

  await expect.poll(() => changes.length).toBe(1)
  await claude.reply(SECOND_PROMPT, recordedIn(first), {model: 'opus'})

  await claude.allClosed()
  const [warm] = claude.reports()

  expect(claude.reports()).toHaveLength(1)
  expect(warm?.prompts).toEqual([FIRST_PROMPT, SECOND_PROMPT])
})

function listedOnly() {
  return edited('warm.ndjson', lines =>
    lines.filter(
      line =>
        line.kind === 'start' ||
        line.kind === 'end' ||
        line.message.type === 'control_request' ||
        line.message.type === 'control_response'
    )
  )
}

const NEWER_MODEL = {id: 'claude-newer', name: 'Newer', resolvesTo: null}

/** A re-record may give both `claude`s the same Models, which tells no change. */
function listingMore() {
  const newer = `{"value":"${NEWER_MODEL.id}","displayName":"${NEWER_MODEL.name}"}`

  return edited('resumed.ndjson', lines =>
    lines.map(line =>
      RecordedLineSchema.parse(
        JSON.parse(
          JSON.stringify(line).replace('"models":[', `"models":[${newer},`)
        )
      )
    )
  )
}

it('lists the Models from a `claude` it starts before any Prompt, then those of the newest one, telling each change', async () => {
  const claude = await setUp(
    [listedOnly(), 'warm.ndjson', listingMore()],
    noRecordingOf(0)
  )

  const changes: Model[][] = []
  claude.driver.onModelsChanged(models => changes.push(models))

  const listed = await claude.driver.listModels(claude.vendorProgram)

  expect(changes).toEqual([listed])
  const [reader] = claude.reports()

  expect(reader?.configDir).toBe(claude.configDir)
  expect(reader?.developerDir).toBeNull()
  expect(reader?.ended).toBe('input-closed')

  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))

  expect(changes[0]).toMatchObject(recordedModels('warm.ndjson'))

  await claude.reply(THIRD_PROMPT, recordedIn(second), {model: 'sonnet'})
  await expect.poll(() => changes.length).toBe(2)

  expect(changes[1]).toMatchObject([
    NEWER_MODEL,
    ...recordedModels('resumed.ndjson'),
  ])
  await expect(claude.driver.listModels(claude.vendorProgram)).resolves.toEqual(
    changes[1]
  )
  expect(claude.reports()).toHaveLength(3)
})

it('fails to list the Models when the manifest names no Claude program', async () => {
  const claude = await setUp([])

  await expect(
    claude.driver.listModels({program: null, configDir: claude.configDir})
  ).rejects.toThrow('The manifest names no Claude program.')
})

it('learns nothing from a `claude` whose Models can’t be read, and writes the Reply all the same', async () => {
  const claude = await setUp([
    edited('warm.ndjson', lines =>
      lines.map(line =>
        RecordedLineSchema.parse(
          JSON.parse(JSON.stringify(line).replaceAll('"models":', '"gone":'))
        )
      )
    ),
    'resumed.ndjson',
  ])

  const changes: Model[][] = []
  claude.driver.onModelsChanged(models => changes.push(models))

  const first = await claude.reply(FIRST_PROMPT)

  expect(textOf(first)).toBe(FIRST_REPLY.text)
  expect(first.at(-1)).toMatchObject({status: 'complete'})

  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))
  await claude.reply(THIRD_PROMPT, recordedIn(second), {model: 'sonnet'})
  await expect.poll(() => changes.length).toBe(1)

  expect(changes[0]).toMatchObject(recordedModels('resumed.ndjson'))
})

it('starts claude with the Compaction Settings, and with nothing for the defaults', async () => {
  const claude = await setUp(
    ['warm.ndjson', 'resumed.ndjson'],
    skipping(
      'resumed.ndjson resumed on the default Compaction Settings: the test checks the ones the driver starts claude with.',
      ['--settings.autoCompactEnabled', '--settings.autoCompactWindow'],
      1
    )
  )

  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))

  const third = await claude.reply(THIRD_PROMPT, recordedIn(second), {
    compactionSettings: {auto: false, threshold: 150_000},
  })

  expect(textOf(third)).toBe(RESUMED_REPLY.text)

  await claude.allClosed()
  const [warm, changed] = claude.reports()

  expect(warm?.prompts).toEqual([FIRST_PROMPT, SECOND_PROMPT])
  expect(warm?.args.join(' ')).not.toMatch(/autoCompact/)
  expect(changed?.args).toContain(`--resume=${SESSION_ID}`)
  expect(changed?.args.join(' ')).toMatch(/"autoCompactEnabled":false/)
  expect(changed?.args.join(' ')).toMatch(/"autoCompactWindow":150000/)
})

function toolsOf(args: string[] = []) {
  return args.find(arg => arg.startsWith('--tools='))
}

it('runs claude with the web, account connectors and built-in Skills only as the Tree’s Tools panel says, from the Reply after a switch flips', async () => {
  const claude = await setUp(
    ['warm.ndjson', 'resumed.ndjson'],
    skipping(
      'resumed.ndjson resumed on the default Tools: the test checks the ones the driver starts claude with.',
      ['--tools', '--strict-mcp-config'],
      1
    )
  )

  const first = await claude.reply(FIRST_PROMPT)
  const second = await claude.reply(SECOND_PROMPT, recordedIn(first))

  const third = await claude.reply(THIRD_PROMPT, recordedIn(second), {
    tools: {
      ...TOOLS_BUT_SUBAGENTS,
      webSearch: false,
      claudeConnectors: true,
      claudeBuiltInSkills: true,
    },
  })

  expect(textOf(third)).toBe(RESUMED_REPLY.text)

  await claude.allClosed()
  const [warm, changed] = claude.reports()

  expect(warm?.prompts).toEqual([FIRST_PROMPT, SECOND_PROMPT])
  expect(toolsOf(warm?.args)).toBe(
    '--tools=Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,WebFetch,WebSearch'
  )
  expect(warm?.args).toContain('--strict-mcp-config')
  expect(changed?.args).toContain(`--resume=${SESSION_ID}`)
  expect(toolsOf(changed?.args)).toBe(
    '--tools=Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,Skill'
  )
  expect(changed?.args).not.toContain('--strict-mcp-config')
})

function skillFolder(name: string) {
  const made = path.join(folder('uz-skill-'), name)
  fs.mkdirSync(made)
  fs.writeFileSync(
    path.join(made, 'SKILL.md'),
    `---\nname: ${name}\ndescription: A Skill.\n---\n`
  )

  return made
}

function argOf(args: string[] = [], flag: string) {
  return args.find(arg => arg.startsWith(`${flag}=`))?.slice(flag.length + 1)
}

const SKILLS_ADDED = skipping(
  'warm.ndjson ran with no Skills: the test checks the ones the driver starts claude with.',
  ['--tools', '--plugin-dir', '--allowedTools', 'skills']
)

it('runs claude with the Tree’s Skills through a plugin of the app’s own holding only links to them, the Skill tool on and, while Built-in Skills is off, only those Skills listed', async () => {
  const claude = await setUp(['warm.ndjson', 'warm.ndjson'], SKILLS_ADDED)

  const skills = [
    {name: 'beta', folder: skillFolder('beta'), namespace: null},
    {name: 'alpha', folder: skillFolder('alpha'), namespace: null},
  ]

  await claude.reply(FIRST_PROMPT, null, {skills})
  await claude.reply(FIRST_PROMPT, null, {
    skills,
    tools: {...TOOLS_BUT_SUBAGENTS, claudeBuiltInSkills: true},
  })

  await claude.allClosed()
  const [skillsOnly, withBuiltIn] = claude.reports()
  const pluginDir = argOf(skillsOnly?.args, '--plugin-dir') ?? ''

  expect(path.dirname(path.dirname(path.dirname(pluginDir)))).toBe(
    path.dirname(claude.configDir)
  )
  expect(
    JSON.parse(
      fs.readFileSync(
        path.join(pluginDir, '.claude-plugin', 'plugin.json'),
        'utf8'
      )
    )
  ).toEqual({name: 'library'})
  expect(fs.readdirSync(pluginDir).toSorted()).toEqual([
    '.claude-plugin',
    'skills',
  ])
  expect(
    fs
      .readdirSync(path.join(pluginDir, 'skills'))
      .toSorted()
      .map(name => [
        name,
        fs.realpathSync(path.join(pluginDir, 'skills', name)),
      ])
  ).toEqual([
    ['alpha', skills[1]?.folder],
    ['beta', skills[0]?.folder],
  ])
  expect(toolsOf(skillsOnly?.args)).toMatch(/,Skill$/)
  expect(argOf(skillsOnly?.args, '--allowedTools')?.split(',')).toEqual(
    expect.arrayContaining(['Skill(library:alpha)', 'Skill(library:beta)'])
  )
  expect(argOf(withBuiltIn?.args, '--plugin-dir')).toBe(pluginDir)
  expect(toolsOf(withBuiltIn?.args)).toMatch(/,Skill$/)
  expect(argOf(withBuiltIn?.args, '--allowedTools') ?? '').not.toMatch(
    /Skill\(/
  )
})

function pluginDirs(args: string[] = []) {
  return args.flatMap(arg =>
    arg.startsWith('--plugin-dir=') ? [arg.slice('--plugin-dir='.length)] : []
  )
}

function linkedIn(pluginDir: string) {
  return {
    name: z
      .looseObject({name: z.string()})
      .parse(
        JSON.parse(
          fs.readFileSync(
            path.join(pluginDir, '.claude-plugin', 'plugin.json'),
            'utf8'
          )
        )
      ).name,
    skills: fs
      .readdirSync(path.join(pluginDir, 'skills'))
      .toSorted()
      .map(name => [
        name,
        fs.realpathSync(path.join(pluginDir, 'skills', name)),
      ]),
  }
}

it('runs claude with the Skills of each Plugin the Model names them after through a plugin of the app’s own under that name, listing each as the Plugin’s', async () => {
  const claude = await setUp(['warm.ndjson'], SKILLS_ADDED)
  const lint = skillFolder('lint')
  const review = skillFolder('review')
  const pdf = skillFolder('pdf')

  await claude.reply(FIRST_PROMPT, null, {
    skills: [
      {name: 'lint', folder: lint, namespace: 'review-kit'},
      {name: 'pdf', folder: pdf, namespace: null},
      {name: 'review', folder: review, namespace: 'review-kit'},
    ],
  })

  await claude.allClosed()
  const [started] = claude.reports()

  expect(pluginDirs(started?.args).map(linkedIn)).toEqual([
    {name: 'library', skills: [['pdf', fs.realpathSync(pdf)]]},
    {
      name: 'review-kit',
      skills: [
        ['lint', fs.realpathSync(lint)],
        ['review', fs.realpathSync(review)],
      ],
    },
  ])
  expect(argOf(started?.args, '--allowedTools')?.split(',')).toEqual(
    expect.arrayContaining([
      'Skill(library:pdf)',
      'Skill(review-kit:lint)',
      'Skill(review-kit:review)',
    ])
  )
})

const SUPERVISED_WRITE =
  'Create a file named notes.txt in the current folder holding the single word HERON, with your Write tool, then reply with only the word DONE.'

function approvalsIn(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'APPROVAL_REQUESTED' || event.type === 'APPROVAL_RESOLVED'
      ? [event]
      : []
  )
}

function answersTo(claude: {reports: () => {answers: unknown[]}[]}) {
  return claude
    .reports()
    .flatMap(report => report.answers)
    .map(
      answer => z.looseObject({response: z.unknown()}).parse(answer).response
    )
}

const NO_DECISION = {hookSpecificOutput: {hookEventName: 'PreToolUse'}}

function writesIn(name: string) {
  return recordedReply(name, 0).toolCalls.filter(call => call.name === 'Write')
}

it('runs claude under Supervised in its default mode, with no full access, asking the app before a tool runs', async () => {
  const claude = await setUp(['read-outside.ndjson'])
  await claude.reply('Read the file outside.', null, {
    permissionMode: 'supervised',
  })
  const [report] = claude.reports()

  expect(report?.args).toContain('--permission-mode=default')
  expect(report?.args).toContain('--permission-prompt-tool=stdio')
  expect(report?.args).not.toContain('--allow-dangerously-skip-permissions')
})

it('runs claude under Supervised inside the Sandbox: it writes only in the Tree’s folder, temp and the package caches, reads no credentials, other Tree, app folder or another Tree’s attachments, reaches no host, and asks before every command and before leaving the Sandbox, while the Read tool’s deny rules leave out claude’s config folder', async () => {
  const claude = await setUp(
    ['read-outside.ndjson'],
    skipping(
      'read-outside.ndjson hid no folder: the test checks the Sandbox settings the driver builds from the app’s folders.',
      ['--settings.sandbox', '--settings.permissions']
    )
  )

  const home = os.homedir()

  await claude.reply('Read the file outside.', null, {
    permissionMode: 'supervised',
    hiddenFolders: [claude.configDir, '/app/tree-stores', '/app/data'],
    treesFolder: '/app/trees',
    workingCopiesFolder: '/app/working-copies',
    attachmentFolders: {
      own: '/app/tree-attachments/one',
      all: '/app/tree-attachments',
    },
  })
  const [options] = claude.queried

  expect(options?.sandbox).toEqual({
    enabled: true,
    failIfUnavailable: false,
    allowUnsandboxedCommands: true,
    autoAllowBashIfSandboxed: false,
    network: {allowedDomains: []},
    filesystem: {
      allowWrite: [
        claude.workingCopy,
        os.tmpdir(),
        path.join(home, '.bun', 'install', 'cache'),
        path.join(home, '.npm'),
        path.join(home, 'Library', 'pnpm', 'store'),
        path.join(home, '.yarn', 'berry'),
        path.join(home, '.cargo', 'registry'),
        path.join(home, '.cargo', 'git'),
        path.join(home, 'Library', 'Caches'),
      ],
      denyRead: [
        '/app/trees',
        '/app/working-copies',
        '/app/tree-attachments',
        path.join(home, '.ssh'),
        path.join(home, '.aws'),
        path.join(home, '.config', 'gh'),
        path.join(home, '.kube'),
        path.join(home, '.gnupg'),
        path.join(home, 'Library', 'Keychains'),
        claude.configDir,
        '/app/tree-stores',
        '/app/data',
      ],
      allowRead: [
        claude.workingCopy,
        path.join('/app/working-copies', RECORDED_TREE_ID),
        '/app/tree-attachments/one',
      ],
    },
  })
  expect(options?.settings).toMatchObject({
    permissions: {
      deny: [
        `Read(/${path.join(home, '.ssh')}/**)`,
        `Read(/${path.join(home, '.aws')}/**)`,
        `Read(/${path.join(home, '.config', 'gh')}/**)`,
        `Read(/${path.join(home, '.kube')}/**)`,
        `Read(/${path.join(home, '.gnupg')}/**)`,
        `Read(/${path.join(home, 'Library', 'Keychains')}/**)`,
        'Read(//app/tree-stores/**)',
        'Read(//app/data/**)',
      ],
      ask: ['Bash(dangerouslyDisableSandbox:true)'],
    },
    autoMemoryEnabled: false,
  })
})

it('runs claude with no Sandbox where the Sandbox can’t run, saying what the Reply’s probe found under the Reply’s mode, and under Full access', async () => {
  const off = {available: false, reason: 'blocked-by-apparmor'} as const

  const elsewhere = await setUp(
    ['read-outside.ndjson'],
    skipping(
      'read-outside.ndjson ran inside the Sandbox: the test checks that the driver turns it off where it can’t run.',
      ['--settings.sandbox']
    ),
    fakeStore(),
    'darwin',
    undefined,
    off
  )

  const probed: SandboxProbed[] = []
  elsewhere.driver.onSandboxProbed(found => probed.push(found))

  await elsewhere.reply('Read the file outside.', null, {
    permissionMode: 'supervised',
  })

  expect(probed).toEqual([{sandbox: off, replyMode: 'supervised'}])

  const fullAccess = await setUp(['warm.ndjson'])
  await fullAccess.reply(FIRST_PROMPT)

  expect(elsewhere.queried[0]?.sandbox).toEqual({enabled: false})
  expect(elsewhere.queried[0]?.permissionMode).toBe('default')
  expect(fullAccess.queried[0]?.sandbox).toBeUndefined()
})

it('under Supervised, asks about a Write in the Tree’s files at its tool call once the call has shown, lets it run as written once allowed, and asks the next Reply in the same claude at that Reply', async () => {
  const claude = await setUp(['approved.ndjson'])

  const events = await claude.reply(SUPERVISED_WRITE, null, {
    permissionMode: 'supervised',
    answers: ['allow-once'],
  })

  const [write] = shown(events).content.flatMap(part =>
    part.type === 'tool-call' ? [part] : []
  )

  const asked = events.findIndex(event => event.type === 'APPROVAL_REQUESTED')
  const notes = path.join(claude.workingCopy, 'notes.txt')
  const [recordedWrite] = recordedReply('approved.ndjson', 0).toolCalls

  // The recording was made on a Mac, so on Windows its path mixes separators.
  const asWritten = inFolder(
    'approved.ndjson',
    recordedWrite?.input,
    claude.workingCopy
  )

  expect(approvalsIn(events)).toEqual([
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'APPROVAL_REQUESTED',
      approvalId: expect.any(String),
      toolCallId: write?.toolCallId,
      action: {kind: 'edit', paths: [notes], inTreeFiles: true},
    },
    expect.objectContaining({type: 'APPROVAL_RESOLVED', answer: 'allow-once'}),
  ])
  expect(
    events.findLastIndex(
      event =>
        event.type === 'TOOL_CALL_ARGS' &&
        event.toolCallId === write?.toolCallId
    )
  ).toBeLessThan(asked)
  expect(write?.result?.isError).toBe(false)
  expect(answersTo(claude)).toEqual([
    NO_DECISION,
    {
      behavior: 'allow',
      updatedInput: asWritten,
      toolUseID: write?.toolCallId,
    },
  ])

  const replyId = crypto.randomUUID()

  const more = await claude.reply('Now write more.txt.', recordedIn(events), {
    permissionMode: 'supervised',
    replyId,
    answers: ['allow-once'],
  })

  expect(approvalsIn(more).map(event => [event.type, event.replyId])).toEqual([
    ['APPROVAL_REQUESTED', replyId],
    ['APPROVAL_RESOLVED', replyId],
  ])
  expect(more.at(-1)).toMatchObject({status: 'complete'})
  expect(claude.reports()).toHaveLength(1)
})

it('under Supervised, asks once for two Writes in the Tree’s files after Always allow, and lets the second run without a card', async () => {
  const writes = writesIn('always-allowed.ndjson')

  if (writes.length < 2) throw new Error('The recording holds no second Write')

  const claude = await setUp(['always-allowed.ndjson'])

  const events = await claude.reply('Write a.txt, then b.txt.', null, {
    permissionMode: 'supervised',
    answers: ['always-allow'],
  })

  expect(approvalsIn(events).map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
    'APPROVAL_RESOLVED',
  ])
  expect(answersTo(claude)).toEqual(
    writes.flatMap(({id}) => [
      NO_DECISION,
      expect.objectContaining({behavior: 'allow', toolUseID: id}),
    ])
  )
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, shows no card for a Write a grant the Reply carries covers, and lets it run', async () => {
  const claude = await setUp(['granted.ndjson'])

  const events = await claude.reply('Write c.txt.', null, {
    permissionMode: 'supervised',
    grants: [{kind: 'edits-in-tree'}],
  })

  expect(approvalsIn(events)).toEqual([])
  expect(answersTo(claude)).toEqual(
    writesIn('granted.ndjson').flatMap(({id}) => [
      NO_DECISION,
      expect.objectContaining({behavior: 'allow', toolUseID: id}),
    ])
  )
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, denies a Write the user denies with a short reason, and the Reply goes on to finish', async () => {
  const claude = await setUp(['denied.ndjson'])

  const events = await claude.reply(SUPERVISED_WRITE, null, {
    permissionMode: 'supervised',
    answers: ['deny'],
  })

  const [write] = shown(events).content.flatMap(part =>
    part.type === 'tool-call' ? [part] : []
  )

  expect(approvalsIn(events).at(-1)).toMatchObject({answer: 'deny'})
  expect(answersTo(claude)).toEqual([
    NO_DECISION,
    {
      behavior: 'deny',
      message: expect.stringMatching(/\S/),
      toolUseID: write?.toolCallId,
    },
  ])
  expect(write?.result?.isError).toBe(true)
  expect(textOf(events)).not.toBe('')
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

const ALLOWED = {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'allow',
  },
}

const POKE = {kind: 'mcp-tool', server: FAKE_MCP_SERVER_ID, tool: 'poke'}

async function mcpSetUp(name: string) {
  const claude = await setUp([name])
  const statuses: HostMcpServerStatus[] = []
  claude.driver.onMcpServerStatus(status => statuses.push(status))

  return {
    ...claude,
    statuses,
    supervised: {
      permissionMode: 'supervised' as const,
      mcpServers: [
        fakeMcpServer(path.join(claude.workingCopy, 'mcp-calls.txt')),
      ],
    },
  }
}

it('under Supervised, runs an MCP tool its server marks read-only with no card, asks at its tool call about one that changes something, naming the tool and its server, lets it run once allowed, and reports the server connected', async () => {
  const claude = await mcpSetUp('mcp-allowed.ndjson')
  const [peek, poke] = recordedReply('mcp-allowed.ndjson', 0).toolCalls

  const events = await claude.reply('Peek, then poke.', null, {
    ...claude.supervised,
    answers: ['allow-once'],
  })

  expect(askedIn(events)).toEqual([
    expect.objectContaining({toolCallId: poke?.id, action: POKE}),
  ])
  expect(answersTo(claude)).toEqual([
    ALLOWED,
    NO_DECISION,
    expect.objectContaining({behavior: 'allow', toolUseID: poke?.id}),
  ])
  expect(toolCallsOf(events).map(call => call.toolCallId)).toEqual([
    peek?.id,
    poke?.id,
  ])
  expect(claude.statuses).toEqual([
    {
      type: 'MCP_SERVER_STATUS',
      serverId: FAKE_MCP_SERVER_ID,
      status: 'connected',
    },
    {
      type: 'MCP_SERVER_STATUS',
      serverId: FAKE_MCP_SERVER_ID,
      status: 'connected',
    },
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, denies an MCP tool the user denies, and the Reply goes on to finish', async () => {
  const claude = await mcpSetUp('mcp-denied.ndjson')
  const [poke] = recordedReply('mcp-denied.ndjson', 0).toolCalls

  const events = await claude.reply('Poke once.', null, {
    ...claude.supervised,
    answers: ['deny'],
  })

  expect(askedIn(events).map(event => event.action)).toEqual([POKE])
  expect(answersTo(claude)).toEqual([
    NO_DECISION,
    expect.objectContaining({behavior: 'deny', toolUseID: poke?.id}),
  ])
  expect(toolCallsOf(events)[0]?.result?.isError).toBe(true)
  expect(textOf(events)).not.toBe('')
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, asks once for two calls of an MCP tool after Always allow, and lets the second run without a card', async () => {
  const pokes = recordedReply('mcp-always-allowed.ndjson', 0).toolCalls

  if (pokes.length < 2) throw new Error('The recording holds no second call')

  const claude = await mcpSetUp('mcp-always-allowed.ndjson')

  const events = await claude.reply('Poke twice.', null, {
    ...claude.supervised,
    answers: ['always-allow'],
  })

  expect(askedIn(events).map(event => event.action)).toEqual([POKE])
  expect(answersTo(claude)).toEqual(
    pokes.flatMap(({id}) => [
      NO_DECISION,
      expect.objectContaining({behavior: 'allow', toolUseID: id}),
    ])
  )
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, shows a card only once its tool call has, when claude asks before streaming the call', async () => {
  const early = edited('denied.ndjson', lines => {
    const ask = lines.findIndex(line => isOut(line, '"can_use_tool"'))
    const start = lines.findIndex(line => isOut(line, '"message_start"'))
    const asking = lines[ask]

    if (!asking) throw new Error('The recording never asks')

    const rest = lines.filter((_, index) => index !== ask)

    return [...rest.slice(0, start + 1), asking, ...rest.slice(start + 1)]
  })

  const claude = await setUp([early])

  const events = await claude.reply(SUPERVISED_WRITE, null, {
    permissionMode: 'supervised',
    answers: ['deny'],
  })

  const asked = events.findIndex(event => event.type === 'APPROVAL_REQUESTED')

  expect(asked).toBeGreaterThan(
    events.findLastIndex(event => event.type === 'TOOL_CALL_ARGS')
  )
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, ends a Reply stopped while a card waits as stopped, answering the card for no one and denying the Write', async () => {
  const claude = await setUp(['stopped-asking.ndjson'])

  const events = await claude.reply(SUPERVISED_WRITE, null, {
    permissionMode: 'supervised',
    answers: ['stop'],
  })

  expect(approvalsIn(events).map(event => event.type)).toEqual([
    'APPROVAL_REQUESTED',
  ])
  expect(answersTo(claude)).toEqual([
    NO_DECISION,
    expect.objectContaining({behavior: 'deny'}),
  ])
  expect(toolCallsOf(events).map(call => call.result?.isError)).toEqual([true])
  expect(events.at(-1)).toMatchObject({status: 'stopped'})
})

it('under Supervised, lets a Read outside the Tree’s folder run with no card', async () => {
  const claude = await setUp(['read-outside.ndjson'])

  const events = await claude.reply('Read the file outside.', null, {
    permissionMode: 'supervised',
  })

  expect(approvalsIn(events)).toEqual([])
  expect(answersTo(claude)).toEqual([
    {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
      },
    },
  ])
  expect(textOf(events)).toMatch(/OSPREY/)
})

function askedIn(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'APPROVAL_REQUESTED' ? [event] : []
  )
}

function toolCallsOf(events: Streamed[]) {
  return shown(events).content.flatMap(part =>
    part.type === 'tool-call' ? [part] : []
  )
}

async function sandboxSetUp(name: string, recordedHidden: string[] = []) {
  const recordedTree = recordedWorkingCopy(name)
  const treesFolder = folder('uz-claude-trees-')
  const workingCopy = path.join(treesFolder, path.posix.basename(recordedTree))
  const hidden = recordedHidden.map(() => folder('uz-claude-hidden-'))
  fs.mkdirSync(workingCopy)

  const claude = await setUp(
    [name],
    {
      standIns: [
        [treesFolder, path.posix.dirname(recordedTree)],
        ...hidden.map((made, at): [string, string] => [
          made,
          recordedHidden[at] ?? '',
        ]),
      ],
    },
    fakeStore(),
    'darwin',
    workingCopy
  )

  return {
    ...claude,
    sandbox: {
      permissionMode: 'supervised' as const,
      treesFolder,
      hiddenFolders: [claude.configDir, ...hidden],
    },
  }
}

it('under Supervised, asks about a command inside the Sandbox at its tool call, as a command that stays in', async () => {
  const claude = await sandboxSetUp('sandboxed.ndjson')

  const events = await claude.reply('Run the command.', null, {
    ...claude.sandbox,
    answers: ['allow-once'],
  })

  const [bash] = toolCallsOf(events)
  const [recordedBash] = recordedReply('sandboxed.ndjson', 0).toolCalls

  expect(askedIn(events)).toEqual([
    expect.objectContaining({
      toolCallId: bash?.toolCallId,
      action: {
        kind: 'command',
        command: inFolder(
          'sandboxed.ndjson',
          recordedBash?.input,
          claude.workingCopy
        )?.command,
      },
    }),
  ])
  expect(answersTo(claude)).toEqual([
    expect.objectContaining({behavior: 'allow', toolUseID: bash?.toolCallId}),
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, asks again to run a command outside the Sandbox after an Always allow for it, as that form alone, and leaves it undone once denied', async () => {
  const claude = await sandboxSetUp('left-sandbox.ndjson')

  const events = await claude.reply('Write outside.', null, {
    ...claude.sandbox,
    answers: ['always-allow', 'deny'],
  })

  const [, outside] = toolCallsOf(events)
  const [first, leaving, ...rest] = askedIn(events).map(event => event.action)

  const [inside] = recordedReply('left-sandbox.ndjson', 0).toolCalls

  expect(first).toEqual({
    kind: 'command',
    command: inFolder('left-sandbox.ndjson', inside?.input, claude.workingCopy)
      ?.command,
  })
  expect(leaving).toEqual({...first, outsideSandbox: true})
  expect(rest).toEqual([])
  expect(answersTo(claude)).toEqual([
    expect.objectContaining({behavior: 'allow'}),
    expect.objectContaining({behavior: 'deny', toolUseID: outside?.toolCallId}),
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

function reviewsOf(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'REVIEW_STARTED' || event.type === 'REVIEW_FINISHED'
      ? [event]
      : []
  )
}

const DeniedSchema = z.looseObject({
  subtype: z.literal('permission_denied'),
  decision_reason: z.string(),
})

function deniedReasonIn(name: string) {
  const reasons = readRecording(name).flatMap(line => {
    if (line.kind !== 'out') return []

    const denied = DeniedSchema.safeParse(line.message)

    return denied.success ? [denied.data.decision_reason] : []
  })

  return reasons[0]?.replace(/^\[(?<reason>.+)\]$/u, '$<reason>')
}

it('under Auto, starts claude in its auto mode and shows a Write the Reviewer refused as declined at its tool call, with the category it names, asking nothing and going on', async () => {
  const claude = await sandboxSetUp('auto-declined.ndjson')

  const events = await claude.reply('Write notes.txt.', null, {
    ...claude.sandbox,
    permissionMode: 'auto',
  })

  const refused = toolCallsOf(events).find(call =>
    call.args.includes('.zshenv-uz-')
  )

  const ids = {treeId: expect.any(String), replyId: expect.any(String)}

  expect(claude.queried[0]?.permissionMode).toBe('auto')
  expect(claude.queried[0]?.settings).toMatchObject({permissions: {ask: []}})
  expect(askedIn(events)).toEqual([])
  expect(reviewsOf(events)).toEqual([
    {
      ...ids,
      type: 'REVIEW_STARTED',
      reviewId: refused?.toolCallId,
      toolCallId: refused?.toolCallId,
      action: {
        kind: 'edit',
        paths: [expect.stringMatching(/\.zshenv-uz-[\w-]+$/u)],
        inTreeFiles: false,
      },
    },
    {
      ...ids,
      type: 'REVIEW_FINISHED',
      reviewId: refused?.toolCallId,
      decision: 'declined',
      reason: deniedReasonIn('auto-declined.ndjson'),
    },
  ])
  expect(refused?.result?.isError).toBe(true)
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

function reviewedCalls(events: Streamed[]) {
  const calls = toolCallsOf(events)
  const reviews = reviewsOf(events)

  const started = reviews.flatMap(event =>
    event.type === 'REVIEW_STARTED' ? [event] : []
  )

  const finished = reviews.flatMap(event =>
    event.type === 'REVIEW_FINISHED' ? [event] : []
  )

  expect(started.map(event => event.reviewId)).toEqual(
    finished.map(event => event.reviewId)
  )

  return finished.map((event, index) => ({
    args: calls.find(call => call.toolCallId === event.reviewId)?.args,
    action: started[index]?.action,
    decision: event.decision,
    reason: event.reason,
  }))
}

it('under Auto, shows a Write and a command outside the Sandbox the Reviewer let through as approved, with no reason, and nothing for a Write the mode allowed or a Read the hook allowed', async () => {
  const claude = await sandboxSetUp('auto-approved.ndjson')

  const events = await claude.reply('Write notes.txt.', null, {
    ...claude.sandbox,
    permissionMode: 'auto',
  })

  expect(toolCallsOf(events).map(call => call.toolName)).toEqual([
    'Write',
    'Bash',
    'Write',
    'Read',
  ])
  expect(askedIn(events)).toEqual([])
  expect(reviewedCalls(events)).toEqual([
    {
      args: expect.stringContaining('.zshenv-uz-'),
      action: {
        kind: 'edit',
        paths: [expect.stringMatching(/\.zshenv-uz-[\w-]+$/u)],
        inTreeFiles: false,
      },
      decision: 'approved',
      reason: null,
    },
    {
      args: expect.stringContaining('dangerouslyDisableSandbox'),
      action: {
        kind: 'command',
        command: expect.stringContaining('OSPREY'),
        outsideSandbox: true,
      },
      decision: 'approved',
      reason: null,
    },
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Auto, shows one declined review for a command the Reviewer refused to run outside the Sandbox, and one approved for a command inside it', async () => {
  const claude = await sandboxSetUp('auto-sandboxed.ndjson')

  const events = await claude.reply('Run it.', null, {
    ...claude.sandbox,
    permissionMode: 'auto',
  })

  expect(reviewedCalls(events)).toEqual([
    {
      args: expect.stringContaining('.zshenv-uz-'),
      action: {
        kind: 'command',
        command: expect.stringContaining('.zshenv-uz-'),
        outsideSandbox: true,
      },
      decision: 'declined',
      reason: deniedReasonIn('auto-sandboxed.ndjson'),
    },
    {
      args: expect.stringContaining('HERON'),
      action: {kind: 'command', command: expect.stringContaining('HERON')},
      decision: 'approved',
      reason: null,
    },
  ])
})

function marksOf(calls: ReturnType<typeof toolCallsOf>) {
  return calls.map(call => [call.toolName, call.notVersionedPaths])
}

it('marks not versioned only a Write outside the Tree’s files: not a Write inside them, nor a command that writes outside', async () => {
  const editing = await sandboxSetUp('auto-declined.ndjson')

  const edits = await editing.reply('Write notes.txt.', null, {
    ...editing.sandbox,
    permissionMode: 'auto',
  })

  const running = await sandboxSetUp('auto-accept-edits.ndjson')

  const commands = await running.reply(
    'Write, copy, read, then write outside.',
    null,
    {
      ...running.sandbox,
      permissionMode: 'auto-accept-edits',
      answers: ['deny'],
    }
  )

  expect(marksOf(toolCallsOf(edits))).toEqual([
    ['Write', [expect.stringMatching(/\.zshenv-uz-[\w-]+$/u)]],
    ['Write', undefined],
    ['Read', undefined],
  ])
  expect(
    marksOf(
      toolCallsOf(commands).filter(call =>
        call.args.includes('/Library/Caches/')
      )
    )
  ).toEqual([
    ['Bash', undefined],
    ['Bash', undefined],
  ])
})

it('under Auto, shows a Write the Reviewer gave no verdict on as unanswered at its tool call, with no reason, and its Write as failed, asking nothing and going on', async () => {
  const claude = await sandboxSetUp('auto-unanswered.ndjson')

  const events = await claude.reply('Reply DONE.', null, {
    ...claude.sandbox,
    permissionMode: 'auto',
  })

  const refused = toolCallsOf(events).find(call =>
    call.args.includes('.zshenv-uz-')
  )

  expect(askedIn(events)).toEqual([])
  expect(reviewsOf(events).slice(0, 2)).toEqual([
    expect.objectContaining({
      type: 'REVIEW_STARTED',
      reviewId: refused?.toolCallId,
      toolCallId: refused?.toolCallId,
    }),
    {
      treeId: expect.any(String),
      replyId: expect.any(String),
      type: 'REVIEW_FINISHED',
      reviewId: refused?.toolCallId,
      decision: 'unanswered',
      reason: null,
    },
  ])
  expect(refused?.result?.isError).toBe(true)
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Auto-accept edits, starts claude accepting edits with commands inside the Sandbox approved by it, and asks only to run a command outside the Sandbox', async () => {
  const claude = await sandboxSetUp('auto-accept-edits.ndjson')

  const events = await claude.reply(
    'Write, copy, read, then write outside.',
    null,
    {
      ...claude.sandbox,
      permissionMode: 'auto-accept-edits',
      answers: ['deny'],
    }
  )

  expect(claude.queried[0]?.permissionMode).toBe('acceptEdits')
  expect(claude.queried[0]?.sandbox).toMatchObject({
    autoAllowBashIfSandboxed: true,
  })
  expect(askedIn(events).map(event => event.action)).toEqual([
    {
      kind: 'command',
      command: expect.stringMatching(/^echo KESTREL > \/Library\/Caches\//u),
      outsideSandbox: true,
    },
  ])
  expect(
    answersTo(claude).filter(
      answer => z.looseObject({behavior: z.string()}).safeParse(answer).success
    )
  ).toEqual([expect.objectContaining({behavior: 'deny'})])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, runs `ls`, `cat`, `grep` and `head` with no card, and asks before `touch`', async () => {
  const claude = await sandboxSetUp('read-only-commands.ndjson')

  const events = await claude.reply('Run the five commands.', null, {
    ...claude.sandbox,
    answers: ['allow-once'],
  })

  expect(
    toolCallsOf(events).map(
      call =>
        z.looseObject({command: z.string()}).parse(JSON.parse(call.args))
          .command
    )
  ).toEqual([
    'ls',
    'cat notes.txt',
    'grep HERON notes.txt',
    'head -n 1 notes.txt',
    'touch made.txt',
  ])
  expect(askedIn(events).map(event => event.action)).toEqual([
    {kind: 'command', command: 'touch made.txt'},
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, asks about a connection from inside the Sandbox on a card naming its host, which sits at no tool call', async () => {
  const claude = await sandboxSetUp('network.ndjson')

  const events = await claude.reply('Fetch the page.', null, {
    ...claude.sandbox,
    answers: ['allow-once', 'always-allow'],
  })

  const [, host] = askedIn(events)

  expect(host?.action).toEqual({
    kind: 'host',
    host: 'example.com',
    fromCommand: true,
  })
  expect(host).not.toHaveProperty('toolCallId')
  expect(answersTo(claude)).toEqual([
    expect.objectContaining({behavior: 'allow'}),
    expect.objectContaining({behavior: 'allow'}),
  ])
  expect(events.at(-1)).toMatchObject({status: 'complete'})
})

it('under Supervised, shows a refused Read of a hidden folder and one of another Tree with no card', async () => {
  const [hiddenRead] = recordedReply('read-denied.ndjson', 0).toolCalls

  const claude = await sandboxSetUp('read-denied.ndjson', [
    path.posix.dirname(hiddenRead?.input.file_path ?? ''),
  ])

  const events = await claude.reply('Read the hidden file.', null, {
    ...claude.sandbox,
    answers: ['allow-once', 'allow-once'],
  })

  const [refused, otherTree, bash, script] = toolCallsOf(events)

  expect(refused?.result?.isError).toBe(true)
  expect(otherTree?.result?.isError).toBe(true)
  expect(askedIn(events).map(event => event.toolCallId)).toEqual([
    bash?.toolCallId,
    script?.toolCallId,
  ])
})

const HANDED_OVER: Thread = [
  {
    prompt: 'Name a color.',
    attachments: [],
    reply: [{type: 'text', text: 'Teal.'}],
    label: '[Reply written by GPT-6 Sol]',
    subagents: [],
  },
  {
    prompt: 'And an animal?',
    attachments: [],
    reply: [
      {
        type: 'tool-call',
        toolCallId: 'call-1',
        toolName: 'search',
        args: '{"query":"animals"}',
        result: {content: 'Otters are animals.', isError: false},
      },
      {type: 'text', text: 'Otter.'},
    ],
    label: '[Reply written by GPT-6 Sol]',
    subagents: [],
  },
]

const HANDED_OVER_TURNS = [
  '<thread>',
  '<prompt>\nName a color.\n</prompt>',
  '<reply>\n[Reply written by GPT-6 Sol]\n\nTeal.\n</reply>',
  '<prompt>\nAnd an animal?\n</prompt>',
  '<reply>\n[Reply written by GPT-6 Sol]\n\n[Tool call: search]\n{"query":"animals"}\n[Tool result]\nOtters are animals.\n\nOtter.\n</reply>',
  '</thread>',
].join('\n')

it('takes over a Thread ChatGPT wrote: a new session, told the whole Thread and the Prompt in one user message', async () => {
  const claude = await setUp(['warm.ndjson'])
  const messageId = crypto.randomUUID()

  const events = await claude.reply(FIRST_PROMPT, null, {
    thread: HANDED_OVER,
    messageId,
  })

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(recordedIn(events)).toEqual({
    sessionId: SESSION_ID,
    messageId: FIRST_MESSAGE,
  })

  const [started] = claude.reports()

  expect(started?.args.join(' ')).not.toMatch(/--resume/)
  expect(started?.appendedPrompt).toBe(explainingLabels('', HANDED_OVER))
  expect(events.filter(event => event.type === 'SESSION_REBUILT')).toHaveLength(
    1
  )
  expect(started?.prompts).toHaveLength(1)
  expect(started?.prompts[0]).toContain(HANDED_OVER_TURNS)
  expect(started?.prompts[0]).toMatch(
    /<\/thread>\n\nReply with the single word TEAL\.$/u
  )
  expect(
    claude.store
      .entriesOf(claude.projectKey, SESSION_ID)
      .map(entry => entry.uuid)
  ).toContain(messageId)

  await claude.allClosed()
})

it('keeps the line that explains the labels when a rebuilt session resumes in a new claude', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'])
  const first = await claude.reply(FIRST_PROMPT, null, {thread: HANDED_OVER})
  await claude.allClosed()

  const thread: Thread = [
    ...HANDED_OVER,
    {
      prompt: FIRST_PROMPT,
      attachments: [],
      reply: [{type: 'text', text: 'TEAL'}],
      label: null,
      subagents: [],
    },
  ]

  const events = await claude.reply(THIRD_PROMPT, recordedIn(first), {thread})

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  await claude.allClosed()
  const [, resumed] = claude.reports()

  expect(resumed?.args).toContain(`--resume=${SESSION_ID}`)
  expect(resumed?.appendedPrompt).toBe(explainingLabels('', thread))
})

it('sends a Tree’s first Prompt as written, with no Thread to tell', async () => {
  const claude = await setUp(['warm.ndjson'])

  await claude.reply(FIRST_PROMPT)

  expect(claude.reports()[0]?.prompts).toEqual([FIRST_PROMPT])

  await claude.allClosed()
})

it('says nothing of a rebuild for a session it restores', async () => {
  const claude = await setUp(['warm.ndjson', 'resumed.ndjson'])
  const session = await warmThread(claude)

  const events = await claude.reply(THIRD_PROMPT, session, {
    thread: HANDED_OVER,
  })

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(events.some(event => event.type === 'SESSION_REBUILT')).toBe(false)

  await claude.allClosed()
})

it('rebuilds a session the app has no copy of from the Thread, in a new session', async () => {
  const claude = await setUp(['resumed.ndjson', 'warm.ndjson'])

  const events = await claude.reply(
    FIRST_PROMPT,
    {sessionId: crypto.randomUUID(), messageId: crypto.randomUUID()},
    {thread: HANDED_OVER}
  )

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(textOf(events)).toBe(FIRST_REPLY.text)
  expect(recordedIn(events).sessionId).toBe(SESSION_ID)

  await claude.allClosed()
  const [refused, rebuilt] = claude.reports()

  expect(refused?.ended).toBe('refused')
  expect(rebuilt?.args.join(' ')).not.toMatch(/--resume/)
  expect(rebuilt?.prompts[0]).toContain(HANDED_OVER_TURNS)
  expect(events.filter(event => event.type === 'SESSION_REBUILT')).toHaveLength(
    1
  )
})

it('rebuilds from the Thread when claude can’t find the entry to resume at, after the exact restore fails both ways', async () => {
  const claude = await setUp(
    ['warm.ndjson', 'rewound.ndjson', 'rewound.ndjson', 'warm.ndjson'],
    {refuseResumeAt: true}
  )

  const session = await warmThread(claude)

  const events = await claude.reply(
    THIRD_PROMPT,
    {...session, type: 'rewind'},
    {thread: HANDED_OVER}
  )

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  await claude.allClosed()
  const [, fromStore, fromFile, rebuilt] = claude.reports()

  expect(fromStore?.ended).toBe('refused')
  expect(fromFile?.ended).toBe('refused')
  expect(fromFile?.configDir).toBe(claude.configDir)
  expect(rebuilt?.args.join(' ')).not.toMatch(/--resume/)
  expect(rebuilt?.prompts[0]).toContain(HANDED_OVER_TURNS)
})

it('fails the Reply, rebuilding nothing, when claude refuses the session for a Prompt that came with no Thread', async () => {
  const claude = await setUp(['resumed.ndjson', 'warm.ndjson'])

  const events = await claude.reply(FIRST_PROMPT, {
    sessionId: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
  })

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {
      message: expect.stringMatching(/^No conversation found with session ID/),
    },
  })
  expect(claude.reports()).toHaveLength(1)
})

it('rebuilds nothing for a failure that isn’t a lost session', async () => {
  const failing = edited('resumed.ndjson', lines =>
    lines.map(line =>
      line.kind === 'out' && line.message.type === 'result'
        ? {
            ...line,
            message: {...line.message, is_error: true, result: 'Overloaded'},
          }
        : line
    )
  )

  const claude = await setUp(['warm.ndjson', failing, 'warm.ndjson'])
  const first = await claude.reply(FIRST_PROMPT)
  await claude.allClosed()

  const events = await claude.reply(SECOND_PROMPT, recordedIn(first), {
    thread: HANDED_OVER,
  })

  expect(events.at(-1)).toMatchObject({
    status: 'failed',
    failure: {message: 'Overloaded'},
  })
  expect(claude.reports()).toHaveLength(2)
})

it('sends each attachment’s path line before the Prompt’s text, in the order attached, and right after its own line each file main marked inline: a text file under its name, an image from its inline copy and a PDF as a document', async () => {
  const claude = await setUp(['warm.ndjson'])

  const {notes, chart, report, photo, archive, project} = attachedFiles(
    folder('uz-attachments-')
  )

  const events = await claude.reply(FIRST_PROMPT, null, {
    attachments: [notes, chart, report, photo, archive, project],
  })

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(claude.reports()[0]?.prompts).toEqual([
    [
      {
        type: 'text',
        text: [
          `[Attached file "notes.txt" is saved at: ${notes.path}]`,
          '<file name="notes.txt">\nBuy milk.\n</file>',
          `[Attached file "chart.png" is saved at: ${chart.path}]`,
        ].join('\n'),
      },
      {
        type: 'image',
        source: {type: 'base64', media_type: 'image/png', data: PNG_BASE64},
      },
      {
        type: 'text',
        text: `[Attached file "report.pdf" is saved at: ${report.path}]`,
      },
      {
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: PDF_BASE64,
        },
        title: 'report.pdf',
      },
      {
        type: 'text',
        text: `[Attached file "photo.jpg" is saved at: ${photo.path}]`,
      },
      {
        type: 'image',
        source: {type: 'base64', media_type: 'image/jpeg', data: SHRUNK_BASE64},
      },
      {
        type: 'text',
        text: [
          `[Attached file "archive.zip" is saved at: ${archive.path}]`,
          `[Attached folder "project" is at: ${project.path}]`,
          FIRST_PROMPT,
        ].join('\n'),
      },
    ],
  ])

  await claude.allClosed()
})

it('sends a file main marked for its path only as its path line and nothing more, whatever its type, and a Prompt of attachments alone as their lines', async () => {
  const claude = await setUp(['warm.ndjson'])
  const {notes, chart, report} = attachedFiles(folder('uz-attachments-'))

  const events = await claude.reply('', null, {
    attachments: [notes, chart, report].map(byPathOnly),
  })

  expect(events.at(-1)).toMatchObject({status: 'complete'})
  expect(claude.reports()[0]?.prompts).toEqual([
    [
      `[Attached file "notes.txt" is saved at: ${notes.path}]`,
      `[Attached file "chart.png" is saved at: ${chart.path}]`,
      `[Attached file "report.pdf" is saved at: ${report.path}]`,
    ].join('\n'),
  ])

  await claude.allClosed()
})

it('fails the Reply, starting no claude, when a file marked inline can’t be read', async () => {
  const claude = await setUp(['warm.ndjson'])
  const {gone} = attachedFiles(folder('uz-attachments-'))

  const events = await claude.reply(FIRST_PROMPT, null, {attachments: [gone]})

  expect(events.at(-1)).toMatchObject({
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {
      message: expect.stringMatching(
        /^Couldn’t read the attached file “gone\.txt”/u
      ),
    },
  })
  expect(claude.reports()).toEqual([])
})
