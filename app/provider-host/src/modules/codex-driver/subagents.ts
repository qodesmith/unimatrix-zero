import type {ContentEvent} from '#modules/reply-runs/main'
import type {AppServer} from './app-server'
import type {Notification} from './wire'
import type {ReplyRequest} from '@uz/contract/host'

import {z} from 'zod'

import {createReplyMapper, turnOf} from './replies'
import {createTurnReviews} from './reviews'
import {AgentMessageItemSchema} from './wire'

type ReplyIds = Pick<ReplyRequest, 'treeId' | 'replyId'>

/** Codex reports each Subagent on the thread that started it. */
const SubAgentActivitySchema = z.looseObject({
  type: z.literal('subAgentActivity'),
  kind: z.string(),
  agentThreadId: z.string(),
  model: z.string().nullish().catch(null),
})

/** A message Codex marks as commentary is never the result. */
const AnswerSchema = AgentMessageItemSchema.extend({
  phase: z.string().nullish().catch(null),
})

/** The thread's running total. */
const TotalSchema = z.looseObject({
  total: z.looseObject({totalTokens: z.number().int().nonnegative()}),
})

type TurnCompleted = Extract<Notification, {method: 'turn/completed'}>

type TurnStarted = Extract<Notification, {method: 'turn/started'}>

type TokenUsageUpdated = Extract<
  Notification,
  {method: 'thread/tokenUsage/updated'}
>

const ENDED_AS = {
  completed: 'complete',
  interrupted: 'stopped',
  failed: 'failed',
  inProgress: 'failed',
} as const satisfies Record<TurnCompleted['params']['turn']['status'], string>

interface Subagent {
  id: string
  mapper: ReturnType<typeof createReplyMapper>
  reviews: ReturnType<typeof createTurnReviews>
  result: string | null
  tokens: number | undefined
}

type TurnOwner = 'reply' | Subagent

interface SubagentsOptions {
  server: Pick<AppServer, 'request'>
  ids: ReplyIds
  workingCopy: string
  threadId: string
}

/**
 * A Reply's turn and the Subagents it starts, nested ones too. Each Subagent
 * runs on a thread of its own, its id, and each of its turns names the
 * Reply's turn as `rootTurnId`.
 */
export function createSubagents({
  server,
  ids,
  workingCopy,
  threadId,
}: SubagentsOptions) {
  let replyTurn: string | null = null
  let heardTurn: string | null = null
  let replyEnded = false
  let stopping = false
  const rootTurnOf = new Map<string, string | null | undefined>()
  const subagents = new Map<string, Subagent>()
  const running = new Map<string, Subagent>()
  const announced = new Set<string>()

  function subagentOf(id: string) {
    const known = subagents.get(id)

    if (known) return known

    const subagent: Subagent = {
      id,
      mapper: createReplyMapper(ids, workingCopy, id),
      reviews: createTurnReviews({ids: {...ids, subagentId: id}, workingCopy}),
      result: null,
      tokens: undefined,
    }

    subagents.set(id, subagent)

    return subagent
  }

  async function interrupt(thread: string, turnId: string) {
    await server.request('turn/interrupt', {threadId: thread, turnId})
  }

  function turnStarted({threadId: thread, turn}: TurnStarted['params']) {
    if (replyTurn === null || thread === threadId) return

    if (turn.rootTurnId !== replyTurn) return

    running.set(turn.id, subagentOf(thread))

    if (stopping) void interrupt(thread, turn.id).catch(() => undefined)
  }

  function startedBy(
    notification: Notification,
    parent?: string
  ): ContentEvent[] {
    if (
      notification.method !== 'item/started' &&
      notification.method !== 'item/completed'
    ) {
      return []
    }

    const activity = SubAgentActivitySchema.safeParse(notification.params.item)

    if (!activity.success || activity.data.kind !== 'started') return []

    const {agentThreadId: subagentId, model} = activity.data

    if (announced.has(subagentId)) return []

    announced.add(subagentId)

    return [
      {
        ...ids,
        type: 'SUBAGENT_STARTED',
        subagentId,
        ...(parent === undefined ? {} : {parentSubagentId: parent}),
        task: null,
        model: model ?? null,
      },
    ]
  }

  function usage(subagent: Subagent, {params}: TokenUsageUpdated) {
    const tokens = TotalSchema.safeParse(params.tokenUsage).data?.total
      .totalTokens

    if (tokens === undefined) return []

    subagent.tokens = tokens

    return [
      {
        ...ids,
        type: 'SUBAGENT_UPDATED' as const,
        subagentId: subagent.id,
        tokens,
      },
    ]
  }

  function answered(subagent: Subagent, notification: Notification) {
    if (notification.method !== 'item/completed') return

    const message = AnswerSchema.safeParse(notification.params.item)

    if (!message.success || message.data.phase === 'commentary') return

    subagent.result = message.data.text
  }

  function finished(
    subagent: Subagent,
    completed: TurnCompleted,
    unansweredEdits: string[]
  ): ContentEvent[] {
    const {turn} = completed.params
    running.delete(turn.id)

    return [
      ...subagent.reviews.ended(turn.status === 'interrupted'),
      ...subagent.mapper.neverAllowed(unansweredEdits),
      ...subagent.mapper.map(completed),
      {
        ...ids,
        type: 'SUBAGENT_FINISHED',
        subagentId: subagent.id,
        status: ENDED_AS[turn.status],
        result: subagent.result,
        ...(subagent.tokens === undefined ? {} : {tokens: subagent.tokens}),
      },
    ]
  }

  return {
    /**
     * Called as each line arrives, ahead of the turn's loop: a Subagent's
     * approval request has to be claimed then. That can be before `turn/start`'s
     * answer reaches `begin`, as one read can hold both.
     */
    heard(notification: Notification) {
      if (notification.method !== 'turn/started') return

      const {threadId: thread, turn} = notification.params

      if (thread === threadId) heardTurn = turn.id
      else rootTurnOf.set(thread, turn.rootTurnId)
    },

    /** Whether an approval from this thread is one of this Reply's Subagents'. */
    asksFor(thread: string) {
      return heardTurn !== null && rootTurnOf.get(thread) === heardTurn
    },

    begin(turnId: string) {
      replyTurn = turnId
    },

    /**
     * Null for another thread's turn, and for an item Codex sends after its
     * turn ended, such as a command that outlived a Stop.
     */
    ownerOf(notification: Notification): TurnOwner | null {
      if (notification.method === 'turn/started') {
        turnStarted(notification.params)

        return null
      }

      const turn = turnOf(notification)

      if (turn === null) return null

      if (turn !== replyTurn) return running.get(turn) ?? null

      if (replyEnded) return null

      if (notification.method === 'turn/completed') replyEnded = true

      return 'reply'
    },

    /** A Subagent the Reply's own turn started. */
    startedBy(notification: Notification) {
      return startedBy(notification)
    },

    /** A Subagent's own notification: its steps, tokens and end. */
    map(
      subagent: Subagent,
      notification: Notification,
      unansweredEdits: string[]
    ): ContentEvent[] {
      if (notification.method === 'thread/tokenUsage/updated') {
        return usage(subagent, notification)
      }

      answered(subagent, notification)

      const events = [
        ...startedBy(notification, subagent.id),
        ...subagent.reviews.seen(notification),
      ]

      if (notification.method === 'turn/completed') {
        return [...events, ...finished(subagent, notification, unansweredEdits)]
      }

      return [...events, ...subagent.mapper.map(notification)]
    },

    get running() {
      return running.size > 0
    },

    /** Codex's interrupt of a turn leaves the Subagents it started running. */
    async stop() {
      stopping = true

      const reply =
        replyTurn === null || replyEnded
          ? undefined
          : interrupt(threadId, replyTurn)

      const subagentTurns = [...running].map(async ([turnId, subagent]) =>
        interrupt(subagent.id, turnId)
      )

      await Promise.allSettled(subagentTurns)
      await reply
    },

    /** Once the Reply has failed, its Subagents' work goes nowhere. */
    abandon() {
      stopping = true

      for (const [turnId, subagent] of running) {
        void interrupt(subagent.id, turnId).catch(() => undefined)
      }
    },
  }
}
