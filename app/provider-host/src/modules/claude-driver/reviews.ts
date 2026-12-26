import type {SDKMessage} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {ReplyEvent} from '@uz/contract/turns'

import {z} from 'zod'

import {actionOf, ToolInputSchema} from './permissions'

type ReviewEvent = Extract<
  ReplyEvent,
  {type: 'REVIEW_STARTED' | 'REVIEW_FINISHED'}
>

type ReviewFinished = Extract<ReviewEvent, {type: 'REVIEW_FINISHED'}>

const BRACKETED = /^\[(?<reason>[^\]]+)\]$/u

const UNAVAILABLE = /^classifier unavailable$/iu

function reasonOf(given: string | undefined, message: string) {
  const trimmed = given?.trim() ?? ''
  const reason = trimmed === '' ? message : trimmed

  return BRACKETED.exec(reason)?.groups?.reason ?? reason
}

/** The SDK's types leave `tool_result_meta` out of the `user` message. */
const ToolResultMetaSchema = z.looseObject({
  tool_result_meta: z.array(z.unknown()),
})

const LetThroughSchema = z.looseObject({
  id: z.string(),
  permission_decision: z.looseObject({
    decision: z.literal('accept'),
    reason_type: z.literal('classifier'),
  }),
})

function letThroughIn(message: SDKMessage) {
  const parsed = ToolResultMetaSchema.safeParse(message)

  if (!parsed.success) return []

  return parsed.data.tool_result_meta.flatMap(entry => {
    const letThrough = LetThroughSchema.safeParse(entry)

    return letThrough.success ? [letThrough.data.id] : []
  })
}

/**
 * `claude` reports a refusal before the call's result, and a call it let
 * through only with that result, so an approval shows once the call has run.
 */
export function createClaudeReviews(
  request: Pick<ReplyRequest, 'treeId' | 'replyId' | 'workingCopy'>
) {
  const ids = {treeId: request.treeId, replyId: request.replyId}
  const calls = new Map<string, {name: string; input: unknown}>()

  function reviewEvents(
    toolCallId: string,
    toolName: string,
    outcome: Pick<ReviewFinished, 'decision' | 'reason'>
  ): ReviewEvent[] {
    return [
      {
        ...ids,
        type: 'REVIEW_STARTED',
        reviewId: toolCallId,
        toolCallId,
        action: actionOf(
          toolName,
          ToolInputSchema.parse(calls.get(toolCallId)?.input ?? {}),
          request.workingCopy
        ),
      },
      {...ids, type: 'REVIEW_FINISHED', reviewId: toolCallId, ...outcome},
    ]
  }

  return {
    seen(message: SDKMessage): ReviewEvent[] {
      if (message.type === 'assistant') {
        for (const part of message.message.content) {
          if (part.type === 'tool_use') {
            calls.set(part.id, {name: part.name, input: part.input})
          }
        }

        return []
      }

      if (message.type === 'user') {
        if (message.parent_tool_use_id !== null) return []

        return letThroughIn(message).flatMap(id => {
          const call = calls.get(id)

          return call
            ? reviewEvents(id, call.name, {decision: 'approved', reason: null})
            : []
        })
      }

      if (
        message.type !== 'system' ||
        message.subtype !== 'permission_denied' ||
        message.decision_reason_type !== 'classifier' ||
        message.agent_id !== undefined
      ) {
        return []
      }

      const reason = reasonOf(message.decision_reason, message.message)
      const unanswered = UNAVAILABLE.test(reason)

      return reviewEvents(message.tool_use_id, message.tool_name, {
        decision: unanswered ? 'unanswered' : 'declined',
        reason: unanswered ? null : reason,
      })
    },
  }
}
