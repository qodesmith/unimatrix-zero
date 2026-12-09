import type {AdminAsksByReply} from './live-admin-asks'
import type {ApprovalsByReply} from './live-approvals'
import type {ReplyRunEvent, ReplyRunState} from './reply-run/machine'
import type {QueryClient} from '@tanstack/react-query'
import type {AppEvent} from '@uz/contract/events'
import type {
  ReplyEvent,
  StreamingReply,
  SubagentSteps,
} from '@uz/contract/turns'

import {Store} from '@tanstack/react-store'
import {NEW_REPLY, foldReplyEvent, foldSubagentSteps} from '@uz/contract/turns'

import {adminAsksAfter, adminAsksFromSnapshot} from './live-admin-asks'
import {
  approvalsAfter,
  approvalsFromSnapshot,
  isRetry,
  withoutReply,
} from './live-approvals'
import {replyRunTransition} from './reply-run/machine'
import {addReportedFiles, updateSavedReply, withProgress} from './saved-turns'

export interface ThinkingBlock {
  text: string
  beforePart: number
  startedAt: number
  endedAt: number | null
}

interface LiveState {
  replies: Record<string, StreamingReply>
  thinking: Record<string, ThinkingBlock[]>
  runs: Record<string, ReplyRunState>
  waiting: Record<string, Wait>
  approvals: ApprovalsByReply
  adminAsks: AdminAsksByReply
  subagentSteps: Record<string, SubagentSteps>
}

export type Wait = 'busy' | 'reconnecting'

export type ReplyStore = Store<LiveState>

export function createReplyStore(): ReplyStore {
  return new Store<LiveState>({
    replies: {},
    thinking: {},
    runs: {},
    waiting: {},
    approvals: {},
    adminAsks: {},
    subagentSteps: {},
  })
}

function without<T>(byReply: Record<string, T>, replyId: string) {
  return Object.fromEntries(
    Object.entries(byReply).filter(([id]) => id !== replyId)
  )
}

export function withRun(
  runs: LiveState['runs'],
  replyId: string,
  state: ReplyRunState
) {
  return state.status === 'idle'
    ? without(runs, replyId)
    : {...runs, [replyId]: state}
}

const MOVES_ON: ReadonlySet<ReplyEvent['type']> = new Set([
  'TEXT_DELTA',
  'TEXT_REPLACE',
  'TOOL_CALL_START',
  'RUN_FINISHED',
])

/** A Thinking block stays open across `TOKENS`, which can come mid-thought. */
function foldThinking(
  blocks: ThinkingBlock[],
  event: ReplyEvent,
  partsSoFar: number,
  now: number
): ThinkingBlock[] {
  const last = blocks.at(-1)
  const open = last?.endedAt === null ? last : null

  if (event.type === 'REASONING_DELTA') {
    return open
      ? [...blocks.slice(0, -1), {...open, text: open.text + event.delta}]
      : [
          ...blocks,
          {
            text: event.delta,
            beforePart: partsSoFar,
            startedAt: now,
            endedAt: null,
          },
        ]
  }

  return open && MOVES_ON.has(event.type)
    ? [...blocks.slice(0, -1), {...open, endedAt: now}]
    : blocks
}

function thinkingAfter(
  thinking: LiveState['thinking'],
  event: ReplyEvent,
  current: StreamingReply,
  now: number
) {
  const {replyId} = event
  const blocks = thinking[replyId] ?? []

  if ('subagentId' in event && event.subagentId !== undefined) return thinking

  const startsOver = event.type === 'RUN_STARTED' && blocks.length > 0

  const nextBlocks = foldThinking(
    startsOver ? [] : blocks,
    event,
    current.content.length,
    now
  )

  return nextBlocks === blocks ? thinking : {...thinking, [replyId]: nextBlocks}
}

const RUN_EVENTS: Partial<Record<ReplyEvent['type'], ReplyRunEvent>> = {
  RUN_STARTED: {type: 'runStarted'},
  RUN_FINISHED: {type: 'runFinished'},
}

function runsAfter(runs: LiveState['runs'], event: ReplyEvent) {
  const before = runs[event.replyId]
  const runEvent = RUN_EVENTS[event.type]

  if (!before || !runEvent) return runs

  const after = replyRunTransition(before, runEvent)

  return after === before ? runs : withRun(runs, event.replyId, after)
}

function subagentStepsAfter(
  steps: LiveState['subagentSteps'],
  event: ReplyEvent
) {
  const {replyId} = event

  if (isRetry(event)) return withoutReply(steps, replyId)

  const before = steps[replyId] ?? {}
  const after = foldSubagentSteps(before, event)

  return after === before ? steps : {...steps, [replyId]: after}
}

const ENDS_WAIT: ReadonlySet<ReplyEvent['type']> = new Set([
  'RUN_STARTED',
  'TEXT_DELTA',
  'TEXT_REPLACE',
  'REASONING_DELTA',
  'TOOL_CALL_START',
  'TOOL_CALL_ARGS',
  'TOOL_RESULT',
  'RUN_FINISHED',
])

function waitingAfter(waiting: LiveState['waiting'], event: ReplyEvent) {
  const {replyId} = event

  if (event.type === 'RECONNECTING') {
    const wait: Wait = event.busy ? 'busy' : 'reconnecting'

    return waiting[replyId] === wait ? waiting : {...waiting, [replyId]: wait}
  }

  return waiting[replyId] && ENDS_WAIT.has(event.type)
    ? without(waiting, replyId)
    : waiting
}

/** Neither vendor program says when the connection is back; content does. */
export function markStreamingWaiting(store: ReplyStore) {
  store.setState(state => ({
    ...state,
    waiting: Object.fromEntries(
      Object.keys(state.replies).map(replyId => [
        replyId,
        'reconnecting' as const,
      ])
    ),
  }))
}

export function applyLiveEvent(
  event: AppEvent,
  store: ReplyStore,
  queryClient: QueryClient,
  now: () => number = Date.now
) {
  if (event.type === 'SNAPSHOT') {
    store.setState(state => ({
      ...state,
      replies: Object.fromEntries(
        event.replies.map(reply => [reply.replyId, reply])
      ),
      waiting: Object.fromEntries(
        event.replies.flatMap(({replyId}) => {
          const wait = state.waiting[replyId]

          return wait ? [[replyId, wait]] : []
        })
      ),
      approvals: approvalsFromSnapshot(
        state.approvals,
        event.approvals,
        event.replies,
        now()
      ),
      adminAsks: adminAsksFromSnapshot(
        state.adminAsks,
        event.adminAsks,
        event.replies,
        now()
      ),
    }))
    void queryClient.invalidateQueries({queryKey: ['turns']})

    return
  }

  if (addReportedFiles(queryClient, event) || !('replyId' in event)) return

  const {treeId, replyId} = event
  const {replies, ...rest} = store.state
  const current = replies[replyId] ?? {...NEW_REPLY, treeId, replyId}
  const next = foldReplyEvent(current, event)
  const at = now()

  const after = {
    thinking: thinkingAfter(rest.thinking, event, current, at),
    runs: runsAfter(rest.runs, event),
    waiting: waitingAfter(rest.waiting, event),
    approvals: approvalsAfter(rest.approvals, event, current.content, at),
    adminAsks: adminAsksAfter(
      rest.adminAsks,
      event,
      current.content.length,
      at
    ),
    subagentSteps: subagentStepsAfter(rest.subagentSteps, event),
  }

  if (event.type === 'RUN_FINISHED') {
    updateSavedReply(queryClient, event, saved => withProgress(saved, next))
    store.setState(() => ({replies: without(replies, replyId), ...after}))

    return
  }

  const changed = next !== current || !(replyId in replies)

  const othersChanged =
    after.thinking !== rest.thinking ||
    after.runs !== rest.runs ||
    after.waiting !== rest.waiting ||
    after.approvals !== rest.approvals ||
    after.adminAsks !== rest.adminAsks ||
    after.subagentSteps !== rest.subagentSteps

  if (changed || othersChanged) {
    store.setState(() => ({
      replies: changed ? {...replies, [replyId]: next} : replies,
      ...after,
    }))
  }
}
