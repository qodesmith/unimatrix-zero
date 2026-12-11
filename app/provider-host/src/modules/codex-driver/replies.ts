import type {ContentEvent} from '#modules/reply-runs/main'
import type {Item, Notification, ToolItem} from './wire'
import type {ReplyRequest} from '@uz/contract/host'
import type {SandboxAvailability} from '@uz/contract/providers'
import type {ReplyEvent} from '@uz/contract/turns'

import {codexFailureOf, isBusyStatus} from '#modules/failures/main'
import {isInWorkingCopy} from '#modules/tree-folder/main'
import {z} from 'zod'

import {
  AgentMessageItemSchema,
  CONTEXT_COMPACTION,
  ToolItemSchema,
  pathsReached,
} from './wire'

const TextPartSchema = z.looseObject({
  type: z.literal('text'),
  text: z.string(),
})

function mcpResultText(content: unknown[]) {
  return content
    .flatMap(part => {
      const text = TextPartSchema.safeParse(part)

      return text.success ? [text.data.text] : []
    })
    .join('\n')
}

export type ReplyIds = Pick<ReplyRequest, 'treeId' | 'replyId'>

export type RunFinished = Extract<ReplyEvent, {type: 'RUN_FINISHED'}>

type CodexTurn = Extract<
  Notification,
  {method: 'turn/completed'}
>['params']['turn']

function toolItemOf(item: Item): ToolItem | null {
  const tool = ToolItemSchema.safeParse(item)

  return tool.success ? tool.data : null
}

const NOT_IN_NAMES = /[^\w-]/gu

/** An MCP tool goes by the name Claude gives it, so both read the same. */
function toolNameOf(item: ToolItem) {
  return item.type === 'mcpToolCall'
    ? `mcp__${item.server.replaceAll(NOT_IN_NAMES, '_')}__${item.tool.replaceAll(NOT_IN_NAMES, '_')}`
    : item.type
}

function argsOf(item: ToolItem) {
  if (item.type === 'commandExecution') {
    return {command: item.command, cwd: item.cwd}
  }

  if (item.type === 'mcpToolCall') return item.arguments ?? {}

  return {changes: item.changes}
}

function resultOf(item: ToolItem) {
  if (item.type === 'mcpToolCall') {
    return {
      content: item.error?.message ?? mcpResultText(item.result?.content ?? []),
      isError: item.status !== 'completed',
    }
  }

  if (item.type === 'commandExecution') {
    return {
      content: item.aggregatedOutput ?? '',
      isError:
        item.status !== 'completed' ||
        (item.exitCode !== null && item.exitCode !== 0),
    }
  }

  return {
    content: item.changes
      .map(change => `${change.kind.type} ${change.path}`)
      .join('\n'),
    isError: item.status !== 'completed',
  }
}

const UNFINISHED = {
  commandExecution: 'This command didn’t run to the end.',
  fileChange: 'This edit didn’t finish.',
  mcpToolCall: 'This tool call didn’t finish.',
} as const satisfies Record<ToolItem['type'], string>

const NEVER_ALLOWED = 'This edit was never allowed, so it changed nothing.'

export type EmptyDrives = [string, ...string[]]

function drivesAreEmpty([first, ...rest]: EmptyDrives) {
  const last = rest.pop()

  if (last === undefined) return `Drive ${first} is empty`

  return `Drives ${[first, ...rest].join(', ')} and ${last} are empty`
}

type AccountNotification = Extract<Notification, {method: `account/${string}`}>

function aboutTheAccount(
  notification: Notification
): notification is AccountNotification {
  return notification.method.startsWith('account/')
}

export function turnOf(notification: Notification) {
  if (
    notification.method === 'turn/started' ||
    notification.method === 'turn/completed'
  ) {
    return notification.params.turn.id
  }

  if (
    aboutTheAccount(notification) ||
    notification.method === 'serverRequest/resolved' ||
    notification.method === 'mcpServer/startupStatus/updated' ||
    notification.method === 'mcpServer/oauthLogin/completed'
  ) {
    return null
  }

  return notification.params.turnId
}

/**
 * A finished message's text replaces what streamed; reasoning is never kept.
 * A Subagent's mapper tags all it can with the Subagent.
 */
export function createReplyMapper(
  replyIds: ReplyIds,
  workingCopy: string,
  subagentId?: string
) {
  const ids = subagentId === undefined ? replyIds : {...replyIds, subagentId}
  let shown = ''
  const toolCalls = new Set<string>()
  const unfinished = new Map<string, ToolItem['type']>()

  const messages = new Map<
    string,
    {before: string; text: string; done: boolean}
  >()

  let last: string | null = null
  let retryErrorInfo: unknown

  // After a lost connection, `codex` starts the message over as a new one and
  // never finishes the old, at times without notifying that it retried.
  function dropUnfinished() {
    const message = last === null ? undefined : messages.get(last)

    if (!message || message.done) return false

    shown = message.before

    return true
  }

  function addMessage(
    itemId: string,
    text: string,
    done: boolean
  ): ContentEvent[] {
    const dropped = dropUnfinished()
    messages.set(itemId, {before: shown, text, done})
    shown += text
    last = itemId

    if (dropped) return [{...ids, type: 'TEXT_REPLACE', text: shown}]

    return text === '' ? [] : [{...ids, type: 'TEXT_DELTA', delta: text}]
  }

  function onDelta(itemId: string, delta: string): ContentEvent[] {
    const message = messages.get(itemId)

    if (!message) return addMessage(itemId, delta, false)

    if (last !== itemId) return []

    message.text += delta
    shown += delta

    return [{...ids, type: 'TEXT_DELTA', delta}]
  }

  function onMessage(itemId: string, text: string): ContentEvent[] {
    const message = messages.get(itemId)

    if (!message) return addMessage(itemId, text, true)

    message.done = true

    if (message.text === text || last !== itemId) return []

    message.text = text
    shown = message.before + text

    return [{...ids, type: 'TEXT_REPLACE', text: shown}]
  }

  function editsNotVersioned(item: ToolItem): ContentEvent[] {
    if (item.type !== 'fileChange') return []

    const paths = pathsReached(item.changes).filter(
      file => !isInWorkingCopy(workingCopy, file)
    )

    if (paths.length === 0) return []

    return [
      {...ids, type: 'TOOL_CALL_NOT_VERSIONED', toolCallId: item.id, paths},
    ]
  }

  function startToolCall(item: ToolItem): ContentEvent[] {
    toolCalls.add(item.id)
    shown = ''
    last = null

    return [
      {
        ...ids,
        type: 'TOOL_CALL_START',
        toolCallId: item.id,
        toolName: toolNameOf(item),
      },
      {
        ...ids,
        type: 'TOOL_CALL_ARGS',
        toolCallId: item.id,
        delta: JSON.stringify(argsOf(item)),
      },
      ...editsNotVersioned(item),
    ]
  }

  function finishToolCall(item: ToolItem): ContentEvent[] {
    const started = toolCalls.has(item.id) ? [] : startToolCall(item)
    unfinished.delete(item.id)

    return [
      ...started,
      {...ids, type: 'TOOL_RESULT', toolCallId: item.id, ...resultOf(item)},
    ]
  }

  function onItemCompleted(item: Item, threadId: string): ContentEvent[] {
    const tool = toolItemOf(item)

    if (tool) return finishToolCall(tool)

    if (item.type === CONTEXT_COMPACTION) {
      return [
        {
          ...ids,
          type: 'CONTEXT_COMPACTED',
          sessionId: threadId,
          boundaryId: null,
        },
      ]
    }

    const message = AgentMessageItemSchema.safeParse(item)

    return message.success ? onMessage(message.data.id, message.data.text) : []
  }

  // Codex sends no `item/completed` for a command its Sandbox refused, yet the
  // turn completes.
  function failUnfinished(turn: CodexTurn): ContentEvent[] {
    if (turn.status !== 'completed') return []

    const failed: ContentEvent[] = []

    for (const [toolCallId, toolName] of unfinished) {
      failed.push({
        ...ids,
        type: 'TOOL_RESULT',
        toolCallId,
        content: UNFINISHED[toolName],
        isError: true,
      })
    }

    return failed
  }

  return {
    map(notification: Notification): ContentEvent[] {
      const {method, params} = notification

      if (method === 'error') {
        if (!params.willRetry) return []

        retryErrorInfo = params.error.codexErrorInfo

        return [
          {
            ...replyIds,
            type: 'RECONNECTING',
            busy: isBusyStatus(params.error.httpStatusCode),
          },
        ]
      }

      if (method === 'item/agentMessage/delta') {
        return onDelta(params.itemId, params.delta)
      }

      if (method === 'item/started') {
        const tool = toolItemOf(params.item)

        if (!tool || toolCalls.has(tool.id)) return []

        unfinished.set(tool.id, tool.type)

        return startToolCall(tool)
      }

      if (method === 'turn/completed') {
        return failUnfinished(params.turn)
      }

      if (method === 'item/completed') {
        return onItemCompleted(params.item, params.threadId)
      }

      if (
        method === 'item/reasoning/summaryTextDelta' ||
        method === 'item/reasoning/textDelta'
      ) {
        return [{...ids, type: 'REASONING_DELTA', delta: params.delta}]
      }

      if (method !== 'thread/tokenUsage/updated') return []

      const {last: usage, modelContextWindow} = params.tokenUsage

      const tokens: ContentEvent = {
        ...ids,
        type: 'TOKENS',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        contextSize: usage.totalTokens,
      }

      return [
        modelContextWindow !== null && modelContextWindow > 0
          ? {...tokens, contextWindow: modelContextWindow}
          : tokens,
      ]
    },

    // Codex sends no `item/completed` for an edit whose approval request a
    // Stop dropped. A cut-off edit may have changed its files; this one didn't.
    neverAllowed(edits: string[]): ContentEvent[] {
      return edits.flatMap(toolCallId => {
        if (!unfinished.delete(toolCallId)) return []

        return [
          {
            ...ids,
            type: 'TOOL_RESULT' as const,
            toolCallId,
            content: NEVER_ALLOWED,
            isError: true,
          },
        ]
      })
    },

    blockedOutside(
      turn: CodexTurn,
      letOut: string[],
      emptyDrives: EmptyDrives
    ): ContentEvent[] {
      if (turn.status !== 'completed') return []

      return letOut.flatMap(toolCallId => {
        if (!unfinished.delete(toolCallId)) return []

        return [
          {
            ...ids,
            type: 'TOOL_RESULT' as const,
            toolCallId,
            content: `${drivesAreEmpty(emptyDrives)}, so this command couldn’t run outside the Sandbox. Commands inside the Sandbox still work.`,
            isError: true,
          },
        ]
      })
    },

    finished(turn: CodexTurn, resetsAt?: number): RunFinished {
      if (turn.status === 'completed') {
        return {...replyIds, type: 'RUN_FINISHED', status: 'complete'}
      }

      if (turn.status === 'interrupted') {
        return {...replyIds, type: 'RUN_FINISHED', status: 'stopped'}
      }

      return {
        ...replyIds,
        type: 'RUN_FINISHED',
        status: 'failed',
        failure: codexFailureOf(
          turn.error?.message ?? 'ChatGPT couldn’t finish this Reply.',
          {resetsAt, retryErrorInfo, codexErrorInfo: turn.error?.codexErrorInfo}
        ),
      }
    },
  }
}

type ReplyMapper = ReturnType<typeof createReplyMapper>

/**
 * MXC refuses a command let out of the Sandbox while a drive is empty, and
 * Codex never finishes it (#405). A Reply tells that once, its Subagents
 * included.
 */
export function createOutsideSandbox(
  replyIds: ReplyIds,
  sandbox: SandboxAvailability
) {
  const [first, ...rest] = sandbox.available ? (sandbox.emptyDrives ?? []) : []
  let told = false

  return {
    turnEnded(
      mapper: ReplyMapper,
      turn: CodexTurn,
      letOut: string[]
    ): ContentEvent[] {
      if (first === undefined) return []

      const emptyDrives: EmptyDrives = [first, ...rest]
      const blocked = mapper.blockedOutside(turn, letOut, emptyDrives)

      if (blocked.length === 0 || told) return blocked

      told = true

      return [
        ...blocked,
        {
          ...replyIds,
          type: 'OUTSIDE_SANDBOX_BLOCKED',
          provider: 'chatgpt',
          emptyDrives,
        },
      ]
    },
  }
}
