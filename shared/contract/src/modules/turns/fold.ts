import type {ReplyEvent, ReplyPart, ReplyProgress, Subagent} from './schemas'

export const NEW_REPLY: ReplyProgress = {
  status: 'streaming',
  content: [],
  contextSize: null,
  contextWindow: null,
  failure: null,
  compacted: false,
  rebuilt: false,
  subagents: [],
}

function withLastText(
  content: ReplyPart[],
  text: (current: string) => string
): ReplyPart[] {
  const last = content.at(-1)

  if (last?.type === 'text') {
    return [...content.slice(0, -1), {type: 'text', text: text(last.text)}]
  }

  return [...content, {type: 'text', text: text('')}]
}

function withToolCall(
  content: ReplyPart[],
  toolCallId: string,
  change: (part: Extract<ReplyPart, {type: 'tool-call'}>) => ReplyPart
): ReplyPart[] {
  return content.map(part =>
    part.type === 'tool-call' && part.toolCallId === toolCallId
      ? change(part)
      : part
  )
}

function cutBack(
  content: ReplyPart[],
  toolCallId: string,
  text: string
): ReplyPart[] {
  const at = content.findIndex(
    part => part.type === 'tool-call' && part.toolCallId === toolCallId
  )

  if (at === -1) return content

  const kept = content.slice(0, at)
  const before = kept.at(-1)?.type === 'text' ? kept.slice(0, -1) : kept

  return text === '' ? before : [...before, {type: 'text', text}]
}

const CONTENT_EVENT_TYPES = [
  'TEXT_DELTA',
  'TEXT_REPLACE',
  'CONTENT_CUT_BACK',
  'TOOL_CALL_START',
  'TOOL_CALL_ARGS',
  'TOOL_RESULT',
  'TOOL_CALL_NOT_VERSIONED',
] as const

type ContentEvent = Extract<
  ReplyEvent,
  {type: (typeof CONTENT_EVENT_TYPES)[number]}
>

const CONTENT_EVENTS: ReadonlySet<ReplyEvent['type']> = new Set(
  CONTENT_EVENT_TYPES
)

function changesContent(event: ReplyEvent): event is ContentEvent {
  return CONTENT_EVENTS.has(event.type)
}

function foldContent(content: ReplyPart[], event: ContentEvent): ReplyPart[] {
  if (event.type === 'TEXT_DELTA') {
    return withLastText(content, text => text + event.delta)
  }

  if (event.type === 'TEXT_REPLACE') {
    return withLastText(content, () => event.text)
  }

  if (event.type === 'CONTENT_CUT_BACK') {
    return cutBack(content, event.toolCallId, event.text)
  }

  if (event.type === 'TOOL_CALL_START') {
    const {toolCallId, toolName} = event

    return [
      ...content,
      {type: 'tool-call', toolCallId, toolName, args: '', result: null},
    ]
  }

  if (event.type === 'TOOL_CALL_ARGS') {
    return withToolCall(content, event.toolCallId, part => ({
      ...part,
      args: part.args + event.delta,
    }))
  }

  if (event.type === 'TOOL_CALL_NOT_VERSIONED') {
    return withToolCall(content, event.toolCallId, part => ({
      ...part,
      notVersionedPaths: event.paths,
    }))
  }

  return withToolCall(content, event.toolCallId, part => ({
    ...part,
    result: {content: event.content, isError: event.isError},
  }))
}

type SubagentEvent = Extract<
  ReplyEvent,
  {type: 'SUBAGENT_STARTED' | 'SUBAGENT_UPDATED' | 'SUBAGENT_FINISHED'}
>

function isSubagentEvent(event: ReplyEvent): event is SubagentEvent {
  return (
    event.type === 'SUBAGENT_STARTED' ||
    event.type === 'SUBAGENT_UPDATED' ||
    event.type === 'SUBAGENT_FINISHED'
  )
}

function withSubagent(
  subagents: Subagent[],
  id: string,
  change: (subagent: Subagent) => Subagent
) {
  return subagents.map(subagent =>
    subagent.id === id ? change(subagent) : subagent
  )
}

function foldSubagents(subagents: Subagent[], event: SubagentEvent) {
  const {subagentId} = event

  if (event.type === 'SUBAGENT_STARTED') {
    if (subagents.some(subagent => subagent.id === subagentId)) {
      return subagents
    }

    return [
      ...subagents,
      {
        id: subagentId,
        parentId: event.parentSubagentId ?? null,
        toolCallId: event.toolCallId ?? null,
        task: event.task,
        model: event.model,
        status: 'running' as const,
        tokens: null,
        result: null,
      },
    ]
  }

  if (event.type === 'SUBAGENT_UPDATED') {
    return withSubagent(subagents, subagentId, subagent => ({
      ...subagent,
      model: event.model ?? subagent.model,
      tokens: event.tokens ?? subagent.tokens,
      ...(event.status === undefined
        ? {}
        : {status: event.status, result: null}),
    }))
  }

  return withSubagent(subagents, subagentId, subagent => ({
    ...subagent,
    status: event.status,
    result: event.result,
    tokens: event.tokens ?? subagent.tokens,
  }))
}

/** A Subagent the Provider never reported finished ended with its Reply. */
function endedSubagents(subagents: Subagent[]) {
  return subagents.some(subagent => subagent.status === 'running')
    ? subagents.map(subagent =>
        subagent.status === 'running'
          ? {...subagent, status: 'stopped' as const}
          : subagent
      )
    : subagents
}

/**
 * Main and the window run the same fold, so what main saves is what the window
 * displayed.
 */
export function foldReplyEvent<T extends ReplyProgress>(
  reply: T,
  event: ReplyEvent
): T {
  if (event.type === 'RUN_FINISHED') {
    return {
      ...reply,
      status: event.status,
      contextWindow: event.contextWindow ?? reply.contextWindow,
      failure: event.failure ?? null,
      subagents: endedSubagents(reply.subagents),
    }
  }

  if (isSubagentEvent(event)) {
    return {...reply, subagents: foldSubagents(reply.subagents, event)}
  }

  if (event.type === 'SESSION_REBUILT') return {...reply, rebuilt: true}

  if (
    event.type === 'RECONNECTING' ||
    event.type === 'OUTSIDE_SANDBOX_BLOCKED'
  ) {
    return reply
  }

  if (event.subagentId !== undefined) return reply

  if (event.type === 'TOKENS') {
    return {
      ...reply,
      contextSize: event.contextSize,
      contextWindow: event.contextWindow ?? reply.contextWindow,
    }
  }

  if (event.type === 'CONTEXT_COMPACTED') return {...reply, compacted: true}

  if (!changesContent(event)) return reply

  return {...reply, content: foldContent(reply.content, event)}
}

export type SubagentSteps = Record<string, ReplyPart[]>

/** Only the window keeps steps: a Reply stores its Subagents' rows alone. */
export function foldSubagentSteps(steps: SubagentSteps, event: ReplyEvent) {
  if (!('subagentId' in event) || event.subagentId === undefined) return steps

  if (isSubagentEvent(event) || !changesContent(event)) return steps

  const {subagentId} = event
  const folded = foldContent(steps[subagentId] ?? [], event)

  return {...steps, [subagentId]: folded}
}
