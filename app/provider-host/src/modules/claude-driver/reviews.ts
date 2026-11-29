import type {SDKMessage} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {ReplyEvent} from '@uz/contract/turns'

import {ToolInputSchema, actionOf} from './permissions'

type ReviewEvent = Extract<
  ReplyEvent,
  {type: 'REVIEW_STARTED' | 'REVIEW_FINISHED'}
>

/** `claude` names a refusal's category in brackets: `[Undermining Oversight]`. */
const BRACKETED = /^\[(?<reason>[^\]]+)\]$/u

/** A classifier that can't be reached refuses with this reason. */
const UNAVAILABLE = /^classifier unavailable$/iu

function reasonOf(given: string | undefined, message: string) {
  const trimmed = given?.trim() ?? ''
  const reason = trimmed === '' ? message : trimmed

  return BRACKETED.exec(reason)?.groups?.reason ?? reason
}

/**
 * Under Auto, Claude's classifier sends nothing when it lets a call through,
 * so only a refusal reaches the Reply (`claude-auto-review`).
 */
export function createClaudeReviews(
  request: Pick<ReplyRequest, 'treeId' | 'replyId' | 'treeFolder'>
) {
  const ids = {treeId: request.treeId, replyId: request.replyId}
  const inputs = new Map<string, {name: string; input: unknown}>()

  return {
    seen(message: SDKMessage): ReviewEvent[] {
      if (message.type === 'assistant' && message.parent_tool_use_id === null) {
        for (const part of message.message.content) {
          if (part.type === 'tool_use') {
            inputs.set(part.id, {name: part.name, input: part.input})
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
      const called = inputs.get(toolCallId)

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
            ToolInputSchema.parse(called?.input ?? {}),
            request.treeFolder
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
