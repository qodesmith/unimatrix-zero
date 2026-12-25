import type {SDKMessage} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {ReplyEvent} from '@uz/contract/turns'

import {actionOf, ToolInputSchema} from './permissions'

type ReviewEvent = Extract<
  ReplyEvent,
  {type: 'REVIEW_STARTED' | 'REVIEW_FINISHED'}
>

const BRACKETED = /^\[(?<reason>[^\]]+)\]$/u

const UNAVAILABLE = /^classifier unavailable$/iu

function reasonOf(given: string | undefined, message: string) {
  const trimmed = given?.trim() ?? ''
  const reason = trimmed === '' ? message : trimmed

  return BRACKETED.exec(reason)?.groups?.reason ?? reason
}

/**
 * Only a refusal reaches the Reply, because nothing here reads the
 * `tool_result_meta` that reports a call Claude's Reviewer let through.
 */
export function createClaudeReviews(
  request: Pick<ReplyRequest, 'treeId' | 'replyId' | 'workingCopy'>
) {
  const ids = {treeId: request.treeId, replyId: request.replyId}
  const inputs = new Map<string, unknown>()

  return {
    seen(message: SDKMessage): ReviewEvent[] {
      if (message.type === 'assistant') {
        for (const part of message.message.content) {
          if (part.type === 'tool_use') {
            inputs.set(part.id, part.input)
          }
        }

        return []
      }

      if (
        message.type !== 'system' ||
        message.subtype !== 'permission_denied' ||
        message.decision_reason_type !== 'classifier' ||
        message.agent_id !== undefined
      ) {
        return []
      }

      const {tool_use_id: toolCallId, tool_name: toolName} = message

      const reason = reasonOf(message.decision_reason, message.message)
      const unanswered = UNAVAILABLE.test(reason)

      return [
        {
          ...ids,
          type: 'REVIEW_STARTED',
          reviewId: toolCallId,
          toolCallId,
          action: actionOf(
            toolName,
            ToolInputSchema.parse(inputs.get(toolCallId) ?? {}),
            request.workingCopy
          ),
        },
        {
          ...ids,
          type: 'REVIEW_FINISHED',
          reviewId: toolCallId,
          decision: unanswered ? 'unanswered' : 'declined',
          reason: unanswered ? null : reason,
        },
      ]
    },
  }
}
