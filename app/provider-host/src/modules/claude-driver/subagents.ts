import type {ContentEvent} from '#modules/reply-runs/main'
import type {ReplyIds, ToolUse} from './reply-parts'
import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKTaskNotificationMessage,
  SDKTaskStartedMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type {SubagentStatus} from '@uz/contract/turns'

import {SYNTHETIC_MODEL, notVersionedPaths, toolResultsOf} from './reply-parts'

const FINISHED: Record<
  SDKTaskNotificationMessage['status'],
  Exclude<SubagentStatus, 'running'>
> = {completed: 'complete', failed: 'failed', stopped: 'stopped'}

/**
 * Turns `claude`'s task events and a Subagent's own messages into events
 * tagged with its id, so none of it reaches the Reply's content or Context
 * size. `claude` streams no deltas for a Subagent: each message is whole.
 */
export function createSubagentMapper(ids: ReplyIds, workingCopy: string) {
  const started = new Set<string>()
  const modeled = new Set<string>()
  const toolCalls = new Set<string>()

  function onStarted(message: SDKTaskStartedMessage): ContentEvent[] {
    if (message.task_type !== 'local_agent') return []

    const {task_id: subagentId, tool_use_id: toolCallId} = message
    const parent = message.parent_task_id
    started.add(subagentId)

    return [
      {
        ...ids,
        type: 'SUBAGENT_STARTED',
        subagentId,
        ...(parent !== undefined && started.has(parent)
          ? {parentSubagentId: parent}
          : {}),
        ...(toolCallId === undefined ? {} : {toolCallId}),
        task: message.description,
        model: null,
      },
    ]
  }

  function onFinished(message: SDKTaskNotificationMessage): ContentEvent[] {
    const status = FINISHED[message.status]
    const tokens = message.usage?.total_tokens

    return [
      {
        ...ids,
        type: 'SUBAGENT_FINISHED',
        subagentId: message.task_id,
        status,
        // On a stop `claude` gives the task line here, not a result.
        result: status === 'stopped' ? null : message.summary,
        ...(tokens === undefined ? {} : {tokens}),
      },
    ]
  }

  function firstModel(subagentId: string, model: string): ContentEvent[] {
    if (modeled.has(subagentId)) return []

    modeled.add(subagentId)

    return [{...ids, type: 'SUBAGENT_UPDATED', subagentId, model}]
  }

  function onSystem(message: SDKMessage): ContentEvent[] {
    if (message.type !== 'system') return []

    if (message.subtype === 'task_started') return onStarted(message)

    if (!('task_id' in message) || !started.has(message.task_id)) return []

    if (message.subtype === 'task_progress') {
      return [
        {
          ...ids,
          type: 'SUBAGENT_UPDATED',
          subagentId: message.task_id,
          tokens: message.usage.total_tokens,
        },
      ]
    }

    if (message.subtype === 'task_notification') return onFinished(message)

    return []
  }

  function toolCall(subagentId: string, part: ToolUse): ContentEvent[] {
    if (toolCalls.has(part.id)) return []

    toolCalls.add(part.id)
    const tagged = {...ids, subagentId, toolCallId: part.id}
    const paths = notVersionedPaths(part, workingCopy)

    return [
      {...tagged, type: 'TOOL_CALL_START', toolName: part.name},
      {...tagged, type: 'TOOL_CALL_ARGS', delta: JSON.stringify(part.input)},
      ...(paths === null
        ? []
        : [{...tagged, type: 'TOOL_CALL_NOT_VERSIONED' as const, paths}]),
    ]
  }

  function onAssistant(
    subagentId: string,
    {message}: SDKAssistantMessage
  ): ContentEvent[] {
    if (message.model === SYNTHETIC_MODEL) return []

    const text = message.content
      .flatMap(part => (part.type === 'text' ? [part.text] : []))
      .join('')

    return [
      ...firstModel(subagentId, message.model),
      ...(text === ''
        ? []
        : [{...ids, subagentId, type: 'TEXT_DELTA' as const, delta: text}]),
      ...message.content.flatMap(part =>
        part.type === 'tool_use' ? toolCall(subagentId, part) : []
      ),
    ]
  }

  return {
    onSystem,

    /** One with a `parent_tool_use_id`: a Subagent's own message. */
    onMessage(message: SDKMessage): ContentEvent[] {
      const subagentId = 'agent_id' in message ? message.agent_id : undefined

      if (subagentId === undefined || !started.has(subagentId)) return []

      if (message.type === 'assistant') return onAssistant(subagentId, message)

      if (message.type === 'user') {
        return toolResultsOf(message, toolCalls, {...ids, subagentId})
      }

      return []
    },
  }
}
