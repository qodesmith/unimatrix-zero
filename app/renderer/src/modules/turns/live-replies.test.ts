import type {Turns} from './saved-turns'
import type {AppEvent} from '@uz/contract/events'
import type {ApprovalAction} from '@uz/contract/permissions'
import type {Prompt, Reply} from '@uz/contract/turns'

import {QueryObserver} from '@tanstack/react-query'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {expect, it} from 'vitest'

import {markStreamingWaiting} from './live-replies'
import {createReplay} from './replay'
import {turnsKey} from './saved-turns'

const ids = {treeId: 'tree-1', replyId: 'reply-1'}

function thinkingAfter(events: AppEvent[]) {
  const live = createReplay()

  live.replay(events)

  return live.store.state.thinking[ids.replyId] ?? []
}

const tokens: AppEvent = {
  ...ids,
  type: 'TOKENS',
  inputTokens: 1,
  outputTokens: 1,
  contextSize: 2,
}

it('keeps one Thinking block open across a token report', () => {
  const blocks = thinkingAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'REASONING_DELTA', delta: 'First '},
    tokens,
    {...ids, type: 'REASONING_DELTA', delta: 'and second.'},
  ])

  expect(blocks).toEqual([
    {text: 'First and second.', beforePart: 0, startedAt: 1200, endedAt: null},
  ])
})

it('closes the block once the words start, and opens another before the next part', () => {
  const blocks = thinkingAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'REASONING_DELTA', delta: 'Before the words.'},
    {...ids, type: 'TEXT_DELTA', delta: 'Hello'},
    {...ids, type: 'REASONING_DELTA', delta: 'Before the tool.'},
    {...ids, type: 'TOOL_CALL_START', toolCallId: 'tool-1', toolName: 'search'},
  ])

  expect(blocks).toEqual([
    {text: 'Before the words.', beforePart: 0, startedAt: 1200, endedAt: 1300},
    {text: 'Before the tool.', beforePart: 1, startedAt: 1400, endedAt: 1500},
  ])
})

it('keeps a Subagent’s thinking and words from touching the Reply’s Thinking block', () => {
  const subagent = {...ids, subagentId: 'subagent-1'}

  const blocks = thinkingAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'REASONING_DELTA', delta: 'The Reply’s.'},
    {...subagent, type: 'REASONING_DELTA', delta: 'The Subagent’s.'},
    {...subagent, type: 'TEXT_DELTA', delta: 'Its words.'},
  ])

  expect(blocks).toEqual([
    {text: 'The Reply’s.', beforePart: 0, startedAt: 1200, endedAt: null},
  ])
})

const saved: Reply = {
  id: ids.replyId,
  treeId: ids.treeId,
  promptId: 'prompt-1',
  provider: 'claude',
  model: 'fake',
  status: 'streaming',
  content: [],
  contextSize: null,
  contextWindow: null,
  failure: null,
  compacted: false,
  rebuilt: false,
  subagents: [],
  systemPromptId: '019ab3c0-5e1f-7000-8000-000000000001',
  files: [],
  createdAt: '2026-10-19T12:00:00.000Z',
}

const prompt: Prompt = {
  id: 'prompt-1',
  treeId: ids.treeId,
  parentReplyId: null,
  text: 'Hi',
  attachments: [],
  userEdit: [],
  createdAt: '2026-10-19T12:00:00.000Z',
}

it('moves a failed Reply into the saved Turns with its text so far and why it failed', () => {
  const live = createReplay()
  const key = turnsKey(ids.treeId)

  live.queryClient.setQueryData<Turns>(key, {prompts: [], replies: [saved]})
  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'TEXT_DELTA', delta: 'Half a'},
    {
      ...ids,
      type: 'RUN_FINISHED',
      status: 'failed',
      failure: {code: 'connection-lost', message: 'The stream ended early'},
    },
  ])

  expect(live.queryClient.getQueryData<Turns>(key)?.replies).toEqual([
    {
      ...saved,
      status: 'failed',
      content: [{type: 'text', text: 'Half a'}],
      failure: {code: 'connection-lost', message: 'The stream ended early'},
    },
  ])
  expect(live.store.state.replies[ids.replyId]).toBeUndefined()
})

it('gives a finished Reply its Subagents’ rows in the saved Turns', () => {
  const live = createReplay()
  const key = turnsKey(ids.treeId)

  live.queryClient.setQueryData<Turns>(key, {prompts: [], replies: [saved]})
  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {
      ...ids,
      type: 'SUBAGENT_STARTED',
      subagentId: 'subagent-1',
      task: 'Find the bug',
      model: 'claude-haiku-5-5',
    },
    {
      ...ids,
      type: 'SUBAGENT_FINISHED',
      subagentId: 'subagent-1',
      status: 'complete',
      result: 'Line 4.',
    },
    {...ids, type: 'RUN_FINISHED', status: 'complete'},
  ])

  expect(
    live.queryClient.getQueryData<Turns>(key)?.replies[0]?.subagents
  ).toEqual([
    {
      id: 'subagent-1',
      parentId: null,
      toolCallId: null,
      task: 'Find the bug',
      model: 'claude-haiku-5-5',
      status: 'complete',
      tokens: null,
      result: 'Line 4.',
    },
  ])
})

it('gives a finished Reply the files main says it changed, and streams no Reply for them', () => {
  const live = createReplay()
  const key = turnsKey(ids.treeId)

  live.queryClient.setQueryData<Turns>(key, {prompts: [], replies: [saved]})
  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'RUN_FINISHED', status: 'complete'},
    {
      ...ids,
      type: 'FILES_CHANGED',
      files: [{path: 'notes/plan.md', change: 'created', size: 6}],
    },
  ])

  expect(live.queryClient.getQueryData<Turns>(key)?.replies).toMatchObject([
    {
      status: 'complete',
      files: [{path: 'notes/plan.md', change: 'created', size: 6}],
    },
  ])
  expect(live.store.state.replies[ids.replyId]).toBeUndefined()
})

it('marks a finished Reply’s files not saved when main says its Snapshot couldn’t be written, and streams no Reply for it', () => {
  const live = createReplay()
  const key = turnsKey(ids.treeId)

  live.queryClient.setQueryData<Turns>(key, {prompts: [], replies: [saved]})
  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'RUN_FINISHED', status: 'complete'},
    {...ids, type: 'FILES_NOT_SAVED'},
  ])

  expect(live.queryClient.getQueryData<Turns>(key)?.replies).toMatchObject([
    {status: 'complete', filesNotSaved: true},
  ])
  expect(live.store.state.replies[ids.replyId]).toBeUndefined()
})

it('gives a saved Prompt the files main says the user changed by hand before it, leaving the Tree’s other Prompts as they were', () => {
  const live = createReplay()
  const key = turnsKey(ids.treeId)
  const other = {...prompt, id: 'prompt-2'}

  live.queryClient.setQueryData<Turns>(key, {
    prompts: [prompt, other],
    replies: [saved],
  })
  live.replay([
    {
      type: 'USER_EDITED',
      treeId: ids.treeId,
      promptId: prompt.id,
      files: [{path: 'notes/plan.md', change: 'edited', size: 6}],
    },
  ])

  expect(live.queryClient.getQueryData<Turns>(key)).toEqual({
    prompts: [
      {
        ...prompt,
        userEdit: [{path: 'notes/plan.md', change: 'edited', size: 6}],
      },
      other,
    ],
    replies: [saved],
  })
})

it('keeps a Prompt’s User edit when a list of the Tree’s Turns fetched before main saved it comes back after', async () => {
  const live = createReplay()
  const key = turnsKey(ids.treeId)
  const files = [{path: 'notes/plan.md', change: 'edited' as const, size: 6}]
  const stale: Turns = {prompts: [prompt], replies: [saved]}
  const fresh: Turns = {prompts: [{...prompt, userEdit: files}], replies: []}

  const {promise: staleList, resolve: listStale} =
    Promise.withResolvers<Turns>()

  const lists = [staleList, Promise.resolve({...fresh, replies: [saved]})]

  live.queryClient.setQueryData<Turns>(key, stale)

  const observer = new QueryObserver<Turns>(live.queryClient, {
    queryKey: key,
    queryFn: async () => lists.shift() ?? staleList,
  })

  const unsubscribe = observer.subscribe(() => undefined)

  await expect.poll(() => lists).toHaveLength(1)
  live.replay([
    {type: 'USER_EDITED', treeId: ids.treeId, promptId: prompt.id, files},
  ])
  listStale(stale)

  await expect
    .poll(() => live.queryClient.getQueryData<Turns>(key)?.prompts)
    .toEqual(fresh.prompts)
  unsubscribe()
})

it('starts a retried Reply over, dropping the thinking of its first run', () => {
  const blocks = thinkingAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'REASONING_DELTA', delta: 'The first try.'},
    {...ids, type: 'TEXT_DELTA', delta: 'Hel'},
    {
      ...ids,
      type: 'RUN_FINISHED',
      status: 'failed',
      failure: {code: 'connection-lost', message: 'The stream ended early'},
    },
    {...ids, type: 'RUN_STARTED'},
  ])

  expect(blocks).toEqual([])
})

it('keeps a Stop asked before a retried run starts until that run finishes', () => {
  const live = createReplay()

  live.store.setState(state => ({
    ...state,
    runs: {[ids.replyId]: {status: 'stopping'}},
  }))
  live.replay([{...ids, type: 'RUN_STARTED'}])

  expect(live.store.state.runs[ids.replyId]).toEqual({status: 'stopping'})

  live.replay([{...ids, type: 'RUN_FINISHED', status: 'stopped'}])

  expect(live.store.state.runs[ids.replyId]).toBeUndefined()
})

function waitsAfter(events: AppEvent[]) {
  const live = createReplay()

  live.replay(events)

  return live.store.state.waiting[ids.replyId]
}

const reconnecting: AppEvent = {...ids, type: 'RECONNECTING', busy: false}
const busy: AppEvent = {...ids, type: 'RECONNECTING', busy: true}

it('keeps a Reply waiting from a reconnect, through a token report', () => {
  expect(
    waitsAfter([
      {...ids, type: 'RUN_STARTED'},
      {...ids, type: 'TEXT_DELTA', delta: 'Half a'},
      reconnecting,
      tokens,
    ])
  ).toBe('reconnecting')
})

it('waits as busy or reconnecting by the latest retry', () => {
  const started: AppEvent = {...ids, type: 'RUN_STARTED'}

  expect(waitsAfter([started, reconnecting, busy])).toBe('busy')
  expect(waitsAfter([started, busy, reconnecting])).toBe('reconnecting')
})

it.each([
  {...ids, type: 'TEXT_DELTA', delta: 'line'},
  {...ids, type: 'TEXT_REPLACE', text: 'Half a line'},
  {...ids, type: 'REASONING_DELTA', delta: 'Hmm'},
  {...ids, type: 'TOOL_CALL_START', toolCallId: 'tool-2', toolName: 'search'},
  {...ids, type: 'TOOL_CALL_ARGS', toolCallId: 'tool-1', delta: '{'},
  {
    ...ids,
    type: 'TOOL_RESULT',
    toolCallId: 'tool-1',
    content: 'Found',
    isError: false,
  },
  {...ids, type: 'RUN_STARTED'},
  {...ids, type: 'RUN_FINISHED', status: 'complete'},
] satisfies AppEvent[])('stops waiting at the next $type', event => {
  expect(
    waitsAfter([
      {...ids, type: 'RUN_STARTED'},
      {
        ...ids,
        type: 'TOOL_CALL_START',
        toolCallId: 'tool-1',
        toolName: 'search',
      },
      busy,
      event,
    ])
  ).toBeUndefined()
})

const other = {treeId: 'tree-2', replyId: 'reply-2'}

it('marks every streaming Reply waiting, and no finished one', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...other, type: 'RUN_STARTED'},
    {...other, type: 'RUN_FINISHED', status: 'complete'},
  ])
  markStreamingWaiting(live.store)

  expect(live.store.state.waiting).toEqual({[ids.replyId]: 'reconnecting'})
})

it('keeps a Reply waiting across a snapshot only while the snapshot still streams it', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...other, type: 'RUN_STARTED'},
  ])
  markStreamingWaiting(live.store)

  const kept = live.store.state.replies[ids.replyId]

  if (!kept) throw new Error('The Reply is not streaming')

  live.replay([
    {
      type: 'SNAPSHOT',
      app: {version: '0.0.0'},
      replies: [kept],
      approvals: [],
      adminAsks: [],
      providers: [],
      models: {claude: [], chatgpt: []},
      usage: {claude: null, chatgpt: null},
      lastModel: null,
      signIn: null,
      settings: DEFAULT_SETTINGS,
      systemPrompts: {entries: [...PRESETS]},
      mcpServers: {entries: []},
      mcpServerStatus: [],
      missingPrograms: [],
      skills: {folders: [], plugins: []},
      disk: {level: 'ok'},
      crash: null,
      layout: DEFAULT_LAYOUT,
      themes: BUILT_IN_THEMES,
    },
  ])

  expect(live.store.state.waiting).toEqual({[ids.replyId]: 'reconnecting'})
})

const edit: ApprovalAction = {
  kind: 'edit',
  paths: ['/trees/one/plan.md'],
  inTreeFiles: true,
}

function approvalsAfter(events: AppEvent[]) {
  const live = createReplay()

  live.replay(events)

  return live.store.state.approvals[ids.replyId] ?? []
}

it('puts a card right after the tool call it names, else where the Reply had got to, a Subagent’s included', () => {
  const approvals = approvalsAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'TEXT_DELTA', delta: 'Writing the plan.'},
    {...ids, type: 'TOOL_CALL_START', toolCallId: 'tool-1', toolName: 'Write'},
    {...ids, type: 'TEXT_DELTA', delta: 'And then.'},
    {
      ...ids,
      type: 'APPROVAL_REQUESTED',
      approvalId: 'approval-1',
      toolCallId: 'tool-1',
      action: edit,
    },
    {
      ...ids,
      subagentId: 'subagent-1',
      type: 'APPROVAL_REQUESTED',
      approvalId: 'approval-2',
      toolCallId: 'subagent-tool',
      action: {kind: 'command', command: 'ls'},
    },
    {
      ...ids,
      type: 'REVIEW_STARTED',
      reviewId: 'review-1',
      action: {kind: 'host', host: 'example.com'},
    },
  ])

  expect(
    approvals.map(({id, beforePart, subagentId}) => ({
      id,
      beforePart,
      subagentId,
    }))
  ).toEqual([
    {id: 'approval-1', beforePart: 2, subagentId: null},
    {id: 'approval-2', beforePart: 3, subagentId: 'subagent-1'},
    {id: 'review-1', beforePart: 3, subagentId: null},
  ])
})

it('records the answer to a card and the Reviewer’s decision', () => {
  const approvals = approvalsAfter([
    {...ids, type: 'RUN_STARTED'},
    {
      ...ids,
      type: 'APPROVAL_REQUESTED',
      approvalId: 'approval-1',
      action: edit,
    },
    {...ids, type: 'REVIEW_STARTED', reviewId: 'review-1', action: edit},
    {
      ...ids,
      type: 'APPROVAL_RESOLVED',
      approvalId: 'approval-1',
      answer: 'deny',
    },
    {
      ...ids,
      type: 'REVIEW_FINISHED',
      reviewId: 'review-1',
      decision: 'approved',
      reason: 'Inside the Tree.',
    },
  ])

  expect(approvals).toMatchObject([
    {kind: 'card', answer: 'deny'},
    {
      kind: 'review',
      decision: {decision: 'approved', reason: 'Inside the Tree.'},
    },
  ])
})

it('keeps answered cards and decided reviews once the Reply finishes, dropping those still open', () => {
  const approvals = approvalsAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'APPROVAL_REQUESTED', approvalId: 'answered', action: edit},
    {
      ...ids,
      type: 'APPROVAL_RESOLVED',
      approvalId: 'answered',
      answer: 'allow-once',
    },
    {...ids, type: 'REVIEW_STARTED', reviewId: 'decided', action: edit},
    {
      ...ids,
      type: 'REVIEW_FINISHED',
      reviewId: 'decided',
      decision: 'unanswered',
      reason: null,
    },
    {...ids, type: 'APPROVAL_REQUESTED', approvalId: 'waiting', action: edit},
    {...ids, type: 'REVIEW_STARTED', reviewId: 'reviewing', action: edit},
    {...ids, type: 'RUN_FINISHED', status: 'stopped'},
  ])

  expect(approvals.map(({id}) => id)).toEqual(['answered', 'decided'])
})

function snapshotOf(
  replies: Extract<AppEvent, {type: 'SNAPSHOT'}>['replies'],
  approvals: Extract<AppEvent, {type: 'SNAPSHOT'}>['approvals'],
  adminAsks: Extract<AppEvent, {type: 'SNAPSHOT'}>['adminAsks'] = []
): AppEvent {
  return {
    type: 'SNAPSHOT',
    app: {version: '0.0.0'},
    replies,
    approvals,
    adminAsks,
    providers: [],
    models: {claude: [], chatgpt: []},
    usage: {claude: null, chatgpt: null},
    lastModel: null,
    signIn: null,
    settings: DEFAULT_SETTINGS,
    systemPrompts: {entries: [...PRESETS]},
    mcpServers: {entries: []},
    mcpServerStatus: [],
    missingPrograms: [],
    skills: {folders: [], plugins: []},
    disk: {level: 'ok'},
    crash: null,
    layout: DEFAULT_LAYOUT,
    themes: BUILT_IN_THEMES,
  }
}

it('shows the cards still waiting to a window that opens while they wait, at their tool call', () => {
  const live = createReplay()

  live.replay([
    snapshotOf(
      [
        {
          ...ids,
          status: 'streaming',
          content: [
            {type: 'text', text: 'Writing it.'},
            {
              type: 'tool-call',
              toolCallId: 'tool-1',
              toolName: 'Write',
              args: '{}',
              result: null,
            },
            {type: 'text', text: 'And more.'},
          ],
          contextSize: null,
          contextWindow: null,
          failure: null,
          compacted: false,
          rebuilt: false,
          subagents: [],
        },
      ],
      [
        {
          ...ids,
          type: 'APPROVAL_REQUESTED',
          approvalId: 'waiting',
          toolCallId: 'tool-1',
          action: edit,
        },
      ]
    ),
  ])

  expect(live.store.state.approvals[ids.replyId]).toMatchObject([
    {id: 'waiting', kind: 'card', answer: null, beforePart: 2, action: edit},
  ])
})

it('keeps answered cards through a new snapshot, drops open ones it no longer lists, and shows each waiting card once', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'APPROVAL_REQUESTED', approvalId: 'answered', action: edit},
    {
      ...ids,
      type: 'APPROVAL_RESOLVED',
      approvalId: 'answered',
      answer: 'deny',
    },
    {...ids, type: 'APPROVAL_REQUESTED', approvalId: 'gone', action: edit},
    {...ids, type: 'APPROVAL_REQUESTED', approvalId: 'waiting', action: edit},
  ])

  const kept = live.store.state.replies[ids.replyId]

  if (!kept) throw new Error('The Reply is not streaming')

  live.replay([
    snapshotOf(
      [kept],
      [
        {
          ...ids,
          type: 'APPROVAL_REQUESTED',
          approvalId: 'waiting',
          action: edit,
        },
      ]
    ),
  ])

  expect(live.store.state.approvals[ids.replyId]?.map(({id}) => id)).toEqual([
    'answered',
    'waiting',
  ])
})

it('starts the cards, reviews and Subagent steps over on a Retry, but not on a Subagent’s start', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {
      ...ids,
      type: 'SUBAGENT_STARTED',
      subagentId: 'subagent-1',
      task: 'Find the bug',
      model: null,
    },
    {
      ...ids,
      type: 'APPROVAL_REQUESTED',
      approvalId: 'approval-1',
      action: edit,
    },
    {...ids, type: 'RUN_STARTED', subagentId: 'subagent-1'},
    {...ids, type: 'TEXT_DELTA', subagentId: 'subagent-1', delta: 'Looking.'},
  ])

  expect(live.store.state.approvals[ids.replyId]).toHaveLength(1)
  expect(live.store.state.subagentSteps[ids.replyId]).toEqual({
    'subagent-1': [{type: 'text', text: 'Looking.'}],
  })

  live.replay([
    {...ids, type: 'RUN_FINISHED', status: 'failed'},
    {...ids, type: 'RUN_STARTED'},
  ])

  expect(live.store.state.approvals[ids.replyId]).toBeUndefined()
  expect(live.store.state.subagentSteps[ids.replyId]).toBeUndefined()
})

it('keeps each Subagent’s steps apart from the Reply’s own content and from another Reply’s, after the Reply finishes', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    {...other, type: 'RUN_STARTED'},
    {...ids, type: 'TEXT_DELTA', delta: 'Main thread.'},
    {...ids, type: 'TEXT_DELTA', subagentId: 'subagent-1', delta: 'Looking.'},
    {
      ...ids,
      type: 'TOOL_CALL_START',
      subagentId: 'subagent-1',
      toolCallId: 'tool-1',
      toolName: 'Bash',
    },
    {
      ...other,
      type: 'TEXT_DELTA',
      subagentId: 'subagent-2',
      delta: 'Other.',
    },
    {...ids, type: 'RUN_FINISHED', status: 'complete'},
  ])

  expect(live.store.state.subagentSteps).toEqual({
    [ids.replyId]: {
      'subagent-1': [
        {type: 'text', text: 'Looking.'},
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'Bash',
          args: '',
          result: null,
        },
      ],
    },
    [other.replyId]: {'subagent-2': [{type: 'text', text: 'Other.'}]},
  })
})

function adminAsked(askId: string, asksPassword = true) {
  return {
    ...ids,
    type: 'ADMIN_ASK_REQUESTED',
    askId,
    command: 'dscacheutil -flushcache',
    asksPassword,
  } as const
}

function adminAsksAfter(events: AppEvent[]) {
  const live = createReplay()

  live.replay(events)

  return live.store.state.adminAsks[ids.replyId] ?? []
}

it('puts an admin ask where the Reply had got to, and records whether it was allowed or denied', () => {
  const asks = adminAsksAfter([
    {...ids, type: 'RUN_STARTED'},
    {...ids, type: 'TEXT_DELTA', delta: 'Flushing the cache.'},
    {...ids, type: 'TOOL_CALL_START', toolCallId: 'tool-1', toolName: 'Bash'},
    adminAsked('ask-1'),
    adminAsked('ask-2', false),
    adminAsked('ask-3'),
    {...ids, type: 'ADMIN_ASK_RESOLVED', askId: 'ask-1', answer: 'allowed'},
    {...ids, type: 'ADMIN_ASK_RESOLVED', askId: 'ask-2', answer: 'denied'},
  ])

  expect(asks).toEqual([
    {
      id: 'ask-1',
      command: 'dscacheutil -flushcache',
      asksPassword: true,
      again: false,
      beforePart: 2,
      arrivedAt: 1400,
      answer: 'allowed',
    },
    {
      id: 'ask-2',
      command: 'dscacheutil -flushcache',
      asksPassword: false,
      again: false,
      beforePart: 2,
      arrivedAt: 1500,
      answer: 'denied',
    },
    {
      id: 'ask-3',
      command: 'dscacheutil -flushcache',
      asksPassword: true,
      again: false,
      beforePart: 2,
      arrivedAt: 1600,
      answer: null,
    },
  ])
})

it('keeps answered admin asks once the Reply finishes, dropping those still open', () => {
  const asks = adminAsksAfter([
    {...ids, type: 'RUN_STARTED'},
    adminAsked('answered'),
    {...ids, type: 'ADMIN_ASK_RESOLVED', askId: 'answered', answer: 'denied'},
    adminAsked('waiting'),
    {...ids, type: 'RUN_FINISHED', status: 'stopped'},
  ])

  expect(asks.map(({id}) => id)).toEqual(['answered'])
})

it('shows the admin asks still waiting to a window that opens while they wait, after what the Reply has so far', () => {
  const live = createReplay()

  live.replay([
    snapshotOf(
      [
        {
          ...ids,
          status: 'streaming',
          content: [{type: 'text', text: 'Flushing the cache.'}],
          contextSize: null,
          contextWindow: null,
          failure: null,
          compacted: false,
          rebuilt: false,
          subagents: [],
        },
      ],
      [],
      [adminAsked('waiting', false)]
    ),
  ])

  expect(live.store.state.adminAsks[ids.replyId]).toEqual([
    {
      id: 'waiting',
      command: 'dscacheutil -flushcache',
      asksPassword: false,
      again: false,
      beforePart: 1,
      arrivedAt: 1100,
      answer: null,
    },
  ])
})

it('keeps answered admin asks through a new snapshot, drops open ones it no longer lists, and shows each waiting one once', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    adminAsked('answered'),
    {...ids, type: 'ADMIN_ASK_RESOLVED', askId: 'answered', answer: 'allowed'},
    adminAsked('gone'),
    adminAsked('waiting'),
  ])

  const kept = live.store.state.replies[ids.replyId]

  if (!kept) throw new Error('The Reply is not streaming')

  live.replay([snapshotOf([kept], [], [adminAsked('waiting')])])

  expect(live.store.state.adminAsks[ids.replyId]?.map(({id}) => id)).toEqual([
    'answered',
    'waiting',
  ])
})

it('starts the admin asks over on a Retry, but not on a Subagent’s start', () => {
  const live = createReplay()

  live.replay([
    {...ids, type: 'RUN_STARTED'},
    adminAsked('ask-1'),
    {...ids, type: 'ADMIN_ASK_RESOLVED', askId: 'ask-1', answer: 'allowed'},
    {...ids, type: 'RUN_STARTED', subagentId: 'subagent-1'},
  ])

  expect(live.store.state.adminAsks[ids.replyId]).toHaveLength(1)

  live.replay([
    {...ids, type: 'RUN_FINISHED', status: 'failed'},
    {...ids, type: 'RUN_STARTED'},
  ])

  expect(live.store.state.adminAsks[ids.replyId]).toBeUndefined()
})
