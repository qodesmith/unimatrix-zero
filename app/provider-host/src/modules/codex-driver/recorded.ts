import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import {CODEX_HOME_STAND_IN, RECORDINGS, RecordedLineSchema} from './replay'

const RequestSchema = z.looseObject({id: z.number(), method: z.string()})
const ResultSchema = z.looseObject({id: z.number(), result: z.looseObject({})})

const NotificationSchema = z.looseObject({
  method: z.string(),
  params: z.looseObject({turnId: z.string().optional()}),
})

const ThreadResultSchema = z.looseObject({
  thread: z.looseObject({id: z.string(), path: z.string()}),
})

const TurnResultSchema = z.looseObject({
  turn: z.looseObject({id: z.string()}),
})

const DeltaSchema = z.looseObject({delta: z.string()})

const CompletedSchema = z.looseObject({
  item: z.looseObject({type: z.string(), text: z.string().optional()}),
})

const CompletedCommandSchema = z.looseObject({
  item: z.looseObject({
    id: z.string(),
    aggregatedOutput: z.string().nullable(),
  }),
})

const CompletedMcpToolCallSchema = z.looseObject({
  item: z.looseObject({
    id: z.string(),
    tool: z.string(),
    status: z.string(),
    error: z.looseObject({message: z.string()}).nullable(),
  }),
})

const TokenUsageSchema = z.looseObject({
  tokenUsage: z.looseObject({
    last: z.looseObject({totalTokens: z.number()}),
    modelContextWindow: z.number().nullable(),
  }),
})

const ApprovalRequestSchema = z.looseObject({itemId: z.string()})

const CommandRequestSchema = z.looseObject({
  itemId: z.string(),
  command: z.string(),
  commandActions: z.tuple([z.looseObject({command: z.string()})]),
})

const ReviewSchema = z.looseObject({
  reviewId: z.string(),
  targetItemId: z.string().nullable(),
  review: z.looseObject({status: z.string(), rationale: z.string().nullable()}),
  action: z.looseObject({
    type: z.string(),
    files: z.array(z.string()).optional(),
  }),
})

const RecordedWindowSchema = z.looseObject({
  usedPercent: z.number(),
  windowDurationMins: z.number(),
  resetsAt: z.number(),
})

const RateLimitsSchema = z.looseObject({
  rateLimits: z.looseObject({
    primary: RecordedWindowSchema,
    secondary: RecordedWindowSchema,
  }),
})

const SubagentStartedSchema = z.looseObject({
  threadId: z.string(),
  item: z.looseObject({
    type: z.literal('subAgentActivity'),
    kind: z.literal('started'),
    agentThreadId: z.string(),
    model: z.string().nullable(),
  }),
})

const InThreadSchema = z.looseObject({threadId: z.string()})

const TurnStartedSchema = z.looseObject({
  threadId: z.string(),
  turn: z.looseObject({id: z.string()}),
})

const FinalAnswerSchema = z.looseObject({
  item: z.looseObject({
    type: z.literal('agentMessage'),
    text: z.string(),
    phase: z.literal('final_answer'),
  }),
})

const CommandSchema = z.looseObject({
  item: z.looseObject({type: z.literal('commandExecution'), id: z.string()}),
})

const TotalUsageSchema = z.looseObject({
  tokenUsage: z.looseObject({
    total: z.looseObject({totalTokens: z.number()}),
  }),
})

type ThreadMethod = 'thread/start' | 'thread/fork' | 'thread/revert'

export function readRecording(name: string) {
  const lines = fs
    .readFileSync(path.join(RECORDINGS, name), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => RecordedLineSchema.parse(JSON.parse(line)))

  function nth<T>(found: T[], at: number, what: string) {
    const value = found[at]

    if (value === undefined) throw new Error(`${name} has no ${what} ${at}`)

    return value
  }

  function resultsOf(method: string) {
    return lines.flatMap((line, at) => {
      if (line.kind !== 'in') return []

      const request = RequestSchema.safeParse(line.message).data

      if (request?.method !== method) return []

      const answer = lines
        .slice(at + 1)
        .flatMap(later =>
          later.kind === 'out'
            ? [ResultSchema.safeParse(later.message).data]
            : []
        )
        .find(result => result?.id === request.id)

      return answer ? [answer.result] : []
    })
  }

  function sent(method: string, withId: boolean) {
    return lines.flatMap(line => {
      if (line.kind !== 'out') return []

      const parsed = NotificationSchema.safeParse(line.message)

      return parsed.data?.method === method && withId === 'id' in line.message
        ? [parsed.data.params]
        : []
    })
  }

  const turnIds = resultsOf('turn/start').map(
    result => TurnResultSchema.parse(result).turn.id
  )

  function turn(at: number) {
    const id = nth(turnIds, at, 'turn/start result')

    function ofTurn(method: string) {
      return sent(method, false).filter(params => params.turnId === id)
    }

    const usage = ofTurn('thread/tokenUsage/updated').map(
      params => TokenUsageSchema.parse(params).tokenUsage
    )

    const messages = ofTurn('item/completed').flatMap(params => {
      const {item} = CompletedSchema.parse(params)

      return item.type === 'agentMessage' ? [item.text ?? ''] : []
    })

    return {
      id,
      messages,
      text: messages.join(''),
      deltas: ofTurn('item/agentMessage/delta').map(
        params => DeltaSchema.parse(params).delta
      ),
      contextSizes: usage.map(each => each.last.totalTokens),
      contextWindow: usage.at(-1)?.modelContextWindow ?? null,
    }
  }

  function onThread(method: string, threadId: string) {
    return sent(method, false).filter(
      params => InThreadSchema.safeParse(params).data?.threadId === threadId
    )
  }

  /** Each Subagent in the order Codex reported it, with what its thread sent. */
  function subagents() {
    return sent('item/completed', false).flatMap(params => {
      const started = SubagentStartedSchema.safeParse(params)

      if (!started.success) return []

      const {threadId: startedOn, item} = started.data
      const id = item.agentThreadId

      const answers = onThread('item/completed', id).flatMap(each => {
        const answer = FinalAnswerSchema.safeParse(each)

        return answer.success ? [answer.data.item.text] : []
      })

      const totals = onThread('thread/tokenUsage/updated', id).map(
        each => TotalUsageSchema.parse(each).tokenUsage.total.totalTokens
      )

      return [
        {
          id,
          startedOn,
          model: item.model,
          turnId: nth(
            onThread('turn/started', id).map(
              each => TurnStartedSchema.parse(each).turn.id
            ),
            0,
            `turn/started on ${id}`
          ),
          result: answers.at(-1) ?? null,
          tokens: totals.at(-1) ?? null,
          commands: onThread('item/started', id).flatMap(each => {
            const command = CommandSchema.safeParse(each)

            return command.success ? [command.data.item.id] : []
          }),
        },
      ]
    })
  }

  return {
    subagents,
    rolloutOf(threadId: string) {
      const read = resultsOf('thread/read').flatMap(result => {
        const {thread} = ThreadResultSchema.parse(result)

        return thread.id === threadId ? [thread.path] : []
      })

      return path.posix.relative(
        CODEX_HOME_STAND_IN,
        nth(read, 0, `thread/read of ${threadId}`)
      )
    },
    thread(method: ThreadMethod) {
      const {thread} = ThreadResultSchema.parse(
        nth(resultsOf(method), 0, `${method} result`)
      )

      return {
        id: thread.id,
        rollout: path.posix.relative(CODEX_HOME_STAND_IN, thread.path),
      }
    },
    turn,
    approvalRequest(method: string) {
      return ApprovalRequestSchema.parse(nth(sent(method, true), 0, method))
    },
    commandRequest(at = 0) {
      const method = 'item/commandExecution/requestApproval'

      const {itemId, command, commandActions} = CommandRequestSchema.parse(
        nth(sent(method, true), at, method)
      )

      return {itemId, command, parsed: commandActions[0].command}
    },
    commandOutput(itemId: string) {
      const completed = sent('item/completed', false).flatMap(params => {
        const {item} = CompletedSchema.parse(params)

        return item.type === 'commandExecution'
          ? [CompletedCommandSchema.parse(params).item]
          : []
      })

      return nth(
        completed.filter(item => item.id === itemId),
        0,
        `item/completed for ${itemId}`
      ).aggregatedOutput
    },
    sandboxFolders() {
      const [start] = lines

      if (start?.kind !== 'start' || !start.sandbox) {
        throw new Error(
          `${name} names no Sandbox folders on its start line. Re-record it with bun run provider-checks (docs/code-style/testing.md).`
        )
      }

      return start.sandbox
    },
    reviews() {
      return sent('item/autoApprovalReview/completed', false).map(params =>
        ReviewSchema.parse(params)
      )
    },
    readRateLimits() {
      return RateLimitsSchema.parse(
        nth(resultsOf('account/rateLimits/read'), 0, 'rate limits read')
      ).rateLimits
    },
    rateLimits(at = 0) {
      return RateLimitsSchema.parse(
        nth(sent('account/rateLimits/updated', false), at, 'rate limits')
      ).rateLimits
    },
    mcpToolCalls() {
      return sent('item/completed', false).flatMap(params => {
        const {item} = CompletedSchema.parse(params)

        return item.type === 'mcpToolCall'
          ? [CompletedMcpToolCallSchema.parse(params).item]
          : []
      })
    },
  }
}
