import type {CodexErrorInfo} from './protocol/v2/CodexErrorInfo'
import type {Notification} from './wire'

import {expect, it} from 'vitest'

import {createReplyMapper} from './replies'
import {NotificationSchema} from './wire'

const ids = {treeId: crypto.randomUUID(), replyId: crypto.randomUUID()}
const inTurn = {threadId: 'thread', turnId: 'turn'}

function delta(itemId: string, text: string): Notification {
  return {
    method: 'item/agentMessage/delta',
    params: {...inTurn, itemId, delta: text},
  }
}

function message(id: string, text: string): Notification {
  return {
    method: 'item/completed',
    params: {...inTurn, item: {type: 'agentMessage', id, text}},
  }
}

function command(method: 'item/started' | 'item/completed'): Notification {
  const done = method === 'item/completed'

  return {
    method,
    params: {
      ...inTurn,
      item: {
        type: 'commandExecution',
        id: 'cmd',
        command: 'ls',
        cwd: '/tree',
        status: done ? 'completed' : 'inProgress',
        aggregatedOutput: done ? 'notes.txt\n' : null,
        exitCode: done ? 0 : null,
      },
    },
  }
}

it('replaces only the text after a tool call, and keeps a message the call cut short', () => {
  const mapper = createReplyMapper(ids, '/tree')

  expect([
    ...mapper.map(delta('a', 'Let me look')),
    ...mapper.map(command('item/started')),
    ...mapper.map(command('item/completed')),
    ...mapper.map(delta('b', 'One fil')),
    ...mapper.map(message('b', 'One file.')),
  ]).toEqual([
    {...ids, type: 'TEXT_DELTA', delta: 'Let me look'},
    {
      ...ids,
      type: 'TOOL_CALL_START',
      toolCallId: 'cmd',
      toolName: 'commandExecution',
    },
    {
      ...ids,
      type: 'TOOL_CALL_ARGS',
      toolCallId: 'cmd',
      delta: '{"command":"ls","cwd":"/tree"}',
    },
    {
      ...ids,
      type: 'TOOL_RESULT',
      toolCallId: 'cmd',
      content: 'notes.txt\n',
      isError: false,
    },
    {...ids, type: 'TEXT_DELTA', delta: 'One fil'},
    {...ids, type: 'TEXT_REPLACE', text: 'One file.'},
  ])
})

function startedCommand(id: string): Notification {
  return {
    method: 'item/started',
    params: {
      ...inTurn,
      item: {
        type: 'commandExecution',
        id,
        command: 'echo hi > /outside.txt',
        cwd: '/tree',
        status: 'inProgress',
        aggregatedOutput: null,
        exitCode: null,
      },
    },
  }
}

function turnEnds(
  status: 'completed' | 'interrupted' | 'failed'
): Notification {
  return {
    method: 'turn/completed',
    params: {
      threadId: inTurn.threadId,
      turn: {id: inTurn.turnId, status, error: null},
    },
  }
}

it('fails a command Codex never finished once its turn completes, and adds nothing to one it did finish', () => {
  const mapper = createReplyMapper(ids, '/tree')

  mapper.map(command('item/started'))
  mapper.map(command('item/completed'))
  mapper.map(startedCommand('refused'))

  expect(mapper.map(turnEnds('completed'))).toEqual([
    {
      ...ids,
      type: 'TOOL_RESULT',
      toolCallId: 'refused',
      content: 'This command didn’t run to the end.',
      isError: true,
    },
  ])
})

it('fails an unfinished edit in its own words', () => {
  const mapper = createReplyMapper(ids, '/tree')

  mapper.map({
    method: 'item/started',
    params: {
      ...inTurn,
      item: {type: 'fileChange', id: 'edit', changes: [], status: 'inProgress'},
    },
  })

  expect(mapper.map(turnEnds('completed'))).toMatchObject([
    {toolCallId: 'edit', content: 'This edit didn’t finish.', isError: true},
  ])
})

it('fails an unfinished MCP tool call in its own words', () => {
  const mapper = createReplyMapper(ids, '/tree')

  mapper.map({
    method: 'item/started',
    params: {
      ...inTurn,
      item: {
        type: 'mcpToolCall',
        id: 'tool',
        server: 'notes',
        tool: 'find',
        status: 'inProgress',
        arguments: {query: 'milk'},
        result: null,
        error: null,
      },
    },
  })

  expect(mapper.map(turnEnds('completed'))).toMatchObject([
    {
      toolCallId: 'tool',
      content: 'This tool call didn’t finish.',
      isError: true,
    },
  ])
})

it('marks a file moved out of the Tree’s files not versioned, naming only where it went', () => {
  const mapper = createReplyMapper(ids, '/tree')

  const events = mapper.map({
    method: 'item/started',
    params: {
      ...inTurn,
      item: {
        type: 'fileChange',
        id: 'edit',
        changes: [
          {
            path: '/tree/notes.txt',
            kind: {type: 'update', move_path: '/elsewhere/notes.txt'},
            diff: '',
          },
          {path: '/tree/kept.txt', kind: {type: 'add'}, diff: ''},
        ],
        status: 'inProgress',
      },
    },
  })

  expect(events.at(-1)).toEqual({
    ...ids,
    type: 'TOOL_CALL_NOT_VERSIONED',
    toolCallId: 'edit',
    paths: ['/elsewhere/notes.txt'],
  })
})

it.each(['interrupted', 'failed'] as const)(
  'leaves an unfinished command open when its turn is %s, which the app shows as cut off',
  status => {
    const mapper = createReplyMapper(ids, '/tree')

    mapper.map(startedCommand('open'))

    expect(mapper.map(turnEnds(status))).toEqual([])
  }
)

it('replaces what streamed when the finished message differs', () => {
  const mapper = createReplyMapper(ids, '/tree')

  expect([
    ...mapper.map(delta('a', 'Hel')),
    ...mapper.map(delta('a', 'lo')),
    ...mapper.map(message('a', 'Hello!')),
  ]).toEqual([
    {...ids, type: 'TEXT_DELTA', delta: 'Hel'},
    {...ids, type: 'TEXT_DELTA', delta: 'lo'},
    {...ids, type: 'TEXT_REPLACE', text: 'Hello!'},
  ])
})

it('drops an unfinished message once the next one starts, and ignores its late delta and finish', () => {
  const mapper = createReplyMapper(ids, '/tree')
  mapper.map(delta('a', 'One. '))
  mapper.map(message('a', 'One. '))
  mapper.map(delta('b', 'Silver Moon\n1\n'))

  expect(mapper.map(delta('c', 'Silver Dawn'))).toEqual([
    {...ids, type: 'TEXT_REPLACE', text: 'One. Silver Dawn'},
  ])
  expect(mapper.map(delta('c', '\n1'))).toEqual([
    {...ids, type: 'TEXT_DELTA', delta: '\n1'},
  ])
  expect(mapper.map(delta('b', '2'))).toEqual([])
  expect(mapper.map(message('b', 'Silver Moon\n1\n2'))).toEqual([])
  expect(mapper.map(message('c', 'Silver Dawn\n1!'))).toEqual([
    {...ids, type: 'TEXT_REPLACE', text: 'One. Silver Dawn\n1!'},
  ])
})

it('drops an unfinished message for one that arrives already finished', () => {
  const mapper = createReplyMapper(ids, '/tree')
  mapper.map(delta('a', 'Silver Moon\n1\n'))

  expect(mapper.map(message('b', 'Silver Dawn\n1'))).toEqual([
    {...ids, type: 'TEXT_REPLACE', text: 'Silver Dawn\n1'},
  ])
})

it('keeps every finished message as the next one starts', () => {
  const mapper = createReplyMapper(ids, '/tree')
  mapper.map(delta('a', 'One.'))
  mapper.map(message('a', 'One.'))

  expect(mapper.map(delta('b', ' Two.'))).toEqual([
    {...ids, type: 'TEXT_DELTA', delta: ' Two.'},
  ])

  mapper.map(message('b', ' Two.'))

  expect(mapper.map(message('c', ' Three.'))).toEqual([
    {...ids, type: 'TEXT_DELTA', delta: ' Three.'},
  ])
})

it('adds a message that never streamed, and leaves one that matches', () => {
  const mapper = createReplyMapper(ids, '/tree')

  expect(mapper.map(message('a', 'Hi'))).toEqual([
    {...ids, type: 'TEXT_DELTA', delta: 'Hi'},
  ])
  expect(mapper.map(message('a', 'Hi'))).toEqual([])
})

function retryNotice(
  willRetry: boolean,
  codexErrorInfo: CodexErrorInfo | null = null
) {
  return NotificationSchema.parse({
    method: 'error',
    params: {
      ...inTurn,
      willRetry,
      error: {message: 'Reconnecting... 2/5', codexErrorInfo},
    },
  })
}

it('reports a wait while Codex retries, and nothing for an error it gives up on', () => {
  const mapper = createReplyMapper(ids, '/tree')

  expect(mapper.map(retryNotice(true))).toEqual([
    {...ids, type: 'RECONNECTING', busy: false},
  ])
  expect(mapper.map(retryNotice(false))).toEqual([])
})

it.each([
  ['a 429', true, {responseStreamDisconnected: {httpStatusCode: 429}}],
  ['a 529', true, {responseStreamConnectionFailed: {httpStatusCode: 529}}],
  ['a 500', false, {responseStreamDisconnected: {httpStatusCode: 500}}],
  ['no status', false, {responseStreamDisconnected: {httpStatusCode: null}}],
  ['a rate limit without a status', false, 'rateLimitExceeded'],
  [
    'a variant without a status',
    false,
    {activeTurnNotSteerable: {turnKind: 'review'}},
  ],
] satisfies [string, boolean, CodexErrorInfo][])(
  'reports a retry of %s as busy: %s',
  (_, busy, codexErrorInfo) => {
    const mapper = createReplyMapper(ids, '/tree')

    expect(mapper.map(retryNotice(true, codexErrorInfo))).toEqual([
      {...ids, type: 'RECONNECTING', busy},
    ])
  }
)

it('passes reasoning on and reads each request’s own token count', () => {
  const mapper = createReplyMapper(ids, '/tree')

  const last = {
    totalTokens: 120,
    inputTokens: 100,
    cachedInputTokens: 80,
    cacheWriteInputTokens: 0,
    outputTokens: 20,
    reasoningOutputTokens: 5,
  }

  const total = {
    totalTokens: 360,
    inputTokens: 300,
    cachedInputTokens: 240,
    cacheWriteInputTokens: 0,
    outputTokens: 60,
    reasoningOutputTokens: 15,
  }

  expect([
    ...mapper.map({
      method: 'item/reasoning/summaryTextDelta',
      params: {...inTurn, delta: 'Thinking'},
    }),
    ...mapper.map({
      method: 'thread/tokenUsage/updated',
      params: {
        ...inTurn,
        tokenUsage: {total, last, modelContextWindow: 475_000},
      },
    }),
  ]).toEqual([
    {...ids, type: 'REASONING_DELTA', delta: 'Thinking'},
    {
      ...ids,
      type: 'TOKENS',
      inputTokens: 100,
      outputTokens: 20,
      contextSize: 120,
      contextWindow: 475_000,
    },
  ])
})

it('leaves the context window out when Codex has none to report', () => {
  const usage = {totalTokens: 120, inputTokens: 100, outputTokens: 20}

  expect(
    createReplyMapper(ids, '/tree').map({
      method: 'thread/tokenUsage/updated',
      params: {
        ...inTurn,
        tokenUsage: {total: usage, last: usage, modelContextWindow: null},
      },
    })
  ).toStrictEqual([
    {
      ...ids,
      type: 'TOKENS',
      inputTokens: 100,
      outputTokens: 20,
      contextSize: 120,
    },
  ])
})

it.each([
  ['completed', null, {status: 'complete'}],
  ['interrupted', null, {status: 'stopped'}],
  [
    'failed',
    {message: 'To use Codex with your ChatGPT plan, upgrade to Plus.'},
    {
      status: 'failed',
      failure: {
        code: 'provider-error',
        message: 'To use Codex with your ChatGPT plan, upgrade to Plus.',
      },
    },
  ],
  [
    'failed',
    null,
    {
      status: 'failed',
      failure: {
        code: 'provider-error',
        message: 'ChatGPT couldn’t finish this Reply.',
      },
    },
  ],
] as const)('ends a %s turn', (status, error, ended) => {
  expect(
    createReplyMapper(ids, '/tree').finished({id: 'turn', status, error})
  ).toEqual({
    ...ids,
    type: 'RUN_FINISHED',
    ...ended,
  })
})

it('ends a turn that overran the Context window as too long', () => {
  const turn = {
    id: 'turn',
    status: 'failed',
    error: {
      message: 'Codex ran out of room in the model’s context window.',
      codexErrorInfo: 'contextWindowExceeded',
      additionalDetails: null,
    },
  } as const

  expect(createReplyMapper(ids, '/tree').finished(turn)).toMatchObject({
    status: 'failed',
    failure: {
      code: 'too-long',
      message: 'Codex ran out of room in the model’s context window.',
    },
  })
})

it('names when a limit lifts as Codex reported it apart from the message', () => {
  const turn = {
    id: 'turn',
    status: 'failed',
    error: {
      message: 'You’ve hit your usage limit.',
      codexErrorInfo: 'usageLimitExceeded',
    },
  } as const

  expect(createReplyMapper(ids, '/tree').finished(turn, 1793970000)).toEqual({
    ...ids,
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {
      code: 'limit-reached',
      message: 'You’ve hit your usage limit.',
      resetsAt: '2026-11-06T13:00:00.000Z',
    },
  })
})

it.each<[string, string, CodexErrorInfo[]]>([
  [
    'a retry with no status',
    'connection-lost',
    [{responseStreamDisconnected: {httpStatusCode: null}}],
  ],
  ['no retry', 'provider-error', []],
  [
    'a retry with a status, the last after one with none',
    'provider-error',
    [
      {responseStreamDisconnected: {httpStatusCode: null}},
      {responseStreamDisconnected: {httpStatusCode: 429}},
    ],
  ],
])('ends a turn that failed as other after %s as %s', (_, code, retries) => {
  const mapper = createReplyMapper(ids, '/tree')

  for (const retry of retries) mapper.map(retryNotice(true, retry))

  mapper.map(retryNotice(false, 'other'))

  expect(
    mapper.finished({
      id: 'turn',
      status: 'failed',
      error: {message: 'stream disconnected', codexErrorInfo: 'other'},
    })
  ).toMatchObject({
    status: 'failed',
    failure: {code, message: 'stream disconnected'},
  })
})
