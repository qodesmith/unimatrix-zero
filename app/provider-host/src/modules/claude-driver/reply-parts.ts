import type {ContentEvent} from '#modules/reply-runs/main'
import type {
  SDKAssistantMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'

import {ToolInputSchema, actionOf} from './permissions'

export type ReplyIds = Pick<ReplyRequest, 'treeId' | 'replyId'>

export type AssistantPart = SDKAssistantMessage['message']['content'][number]

export type ToolUse = Extract<AssistantPart, {type: 'tool_use'}>

type ToolResultContent = Extract<
  Exclude<SDKUserMessage['message']['content'], string>[number],
  {type: 'tool_result'}
>['content']

export const SYNTHETIC_MODEL = '<synthetic>'

function resultText(content: ToolResultContent) {
  if (!Array.isArray(content)) return content ?? ''

  return content
    .map(part => (part.type === 'text' ? part.text : `[${part.type}]`))
    .join('\n')
}

/** The results in a user message for the tool calls in `known`. */
export function toolResultsOf(
  {message}: SDKUserMessage,
  known: ReadonlySet<string>,
  tagged: ReplyIds & {subagentId?: string}
): ContentEvent[] {
  if (!Array.isArray(message.content)) return []

  return message.content.flatMap(part =>
    part.type === 'tool_result' && known.has(part.tool_use_id)
      ? [
          {
            ...tagged,
            type: 'TOOL_RESULT' as const,
            toolCallId: part.tool_use_id,
            content: resultText(part.content),
            isError: part.is_error === true,
          },
        ]
      : []
  )
}

/** What an edit outside the Tree's files writes, or null for any other call. */
export function notVersionedPaths(part: ToolUse, workingCopy: string) {
  const input = ToolInputSchema.safeParse(part.input)

  if (!input.success) return null

  const action = actionOf(part.name, input.data, workingCopy)

  return action.kind === 'edit' && !action.inTreeFiles ? action.paths : null
}
