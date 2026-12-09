import type {RecordedLine, RecordedMessageSchema} from './replay'

import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

import {RECORDINGS, RecordedLineSchema} from './replay'

const ToolInputSchema = z.looseObject({
  command: z.string().optional(),
  content: z.string().optional(),
  file_path: z.string().optional(),
})

type ToolInput = z.infer<typeof ToolInputSchema>

export function readRecording(name: string): RecordedLine[] {
  return fs
    .readFileSync(path.join(RECORDINGS, name), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => RecordedLineSchema.parse(JSON.parse(line)))
}

interface RecordedToolCall {
  id: string
  name: string
  input: ToolInput
  result: string | null
}

interface RecordedReply {
  sessionId: string
  messageId: string
  text: string
  textDeltas: string[]
  streamedBeforeInterrupt: number
  boundaryIds: string[]
  toolCalls: RecordedToolCall[]
}

interface Draft extends Omit<
  RecordedReply,
  'sessionId' | 'messageId' | 'streamedBeforeInterrupt'
> {
  messageId: string | null
  streamedBeforeInterrupt: number | null
}

const ResultSchema = z.looseObject({
  type: z.literal('result'),
  session_id: z.string(),
})

const AssistantSchema = z.looseObject({
  type: z.literal('assistant'),
  uuid: z.string(),
  parent_tool_use_id: z.null(),
  message: z.looseObject({
    model: z.string(),
    content: z.array(z.unknown()),
  }),
})

const TextPartSchema = z.looseObject({
  type: z.literal('text'),
  text: z.string(),
})

const ToolUsePartSchema = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: ToolInputSchema,
})

const ToolResultsSchema = z.looseObject({
  type: z.literal('user'),
  parent_tool_use_id: z.null(),
  message: z.looseObject({content: z.array(z.unknown())}),
})

const ToolResultPartSchema = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: z.string(),
})

const StreamEventSchema = z.looseObject({
  type: z.literal('stream_event'),
  parent_tool_use_id: z.null(),
  event: z.looseObject({type: z.string()}),
})

const TextDeltaSchema = z.looseObject({
  type: z.literal('content_block_delta'),
  delta: z.looseObject({type: z.literal('text_delta'), text: z.string()}),
})

const BoundarySchema = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('compact_boundary'),
  uuid: z.string(),
})

const InterruptSchema = z.looseObject({
  type: z.literal('control_request'),
  request: z.looseObject({subtype: z.literal('interrupt')}),
})

function newDraft(): Draft {
  return {
    messageId: null,
    text: '',
    textDeltas: [],
    streamedBeforeInterrupt: null,
    boundaryIds: [],
    toolCalls: [],
  }
}

function addAssistant(draft: Draft, message: z.infer<typeof AssistantSchema>) {
  if (message.message.model === '<synthetic>') return

  draft.messageId = message.uuid

  for (const part of message.message.content) {
    const text = TextPartSchema.safeParse(part)
    const toolUse = ToolUsePartSchema.safeParse(part)

    if (text.success) draft.text += text.data.text

    if (toolUse.success) {
      const {id, name, input} = toolUse.data
      draft.toolCalls.push({id, name, input, result: null})
    }
  }
}

function addToolResults(draft: Draft, content: unknown[]) {
  for (const part of content) {
    const result = ToolResultPartSchema.safeParse(part)

    const call = draft.toolCalls.find(
      ({id}) => result.success && id === result.data.tool_use_id
    )

    if (call && result.success) call.result = result.data.content
  }
}

function addStreamEvent(
  draft: Draft,
  {event}: z.infer<typeof StreamEventSchema>
) {
  const delta = TextDeltaSchema.safeParse(event)

  if (delta.success) draft.textDeltas.push(delta.data.delta.text)
}

function addOut(draft: Draft, message: z.infer<typeof RecordedMessageSchema>) {
  const assistant = AssistantSchema.safeParse(message)
  const streamed = StreamEventSchema.safeParse(message)
  const boundary = BoundarySchema.safeParse(message)
  const results = ToolResultsSchema.safeParse(message)

  if (assistant.success) addAssistant(draft, assistant.data)

  if (results.success) addToolResults(draft, results.data.message.content)

  if (streamed.success) addStreamEvent(draft, streamed.data)

  if (boundary.success) draft.boundaryIds.push(boundary.data.uuid)
}

function repliesIn(lines: RecordedLine[]) {
  const replies: RecordedReply[] = []
  let draft = newDraft()

  for (const line of lines) {
    if (line.kind === 'in' && InterruptSchema.safeParse(line.message).success) {
      draft.streamedBeforeInterrupt ??= draft.textDeltas.length
    }

    if (line.kind !== 'out') continue

    addOut(draft, line.message)
    const result = ResultSchema.safeParse(line.message)

    if (!result.success) continue

    const {messageId, ...rest} = draft

    if (messageId === null) {
      throw new Error('A Reply has no assistant entry')
    }

    replies.push({
      ...rest,
      sessionId: result.data.session_id,
      messageId,
      streamedBeforeInterrupt:
        draft.streamedBeforeInterrupt ?? draft.textDeltas.length,
    })
    draft = newDraft()
  }

  return replies
}

const read = new Map<string, RecordedReply[]>()

export function recordedReply(name: string, index: number) {
  const replies = read.get(name) ?? repliesIn(readRecording(name))
  read.set(name, replies)
  const reply = replies[index]

  if (!reply) throw new Error(`${name} has no Reply ${index}`)

  return reply
}

const ModelsListedSchema = z.looseObject({
  type: z.literal('control_response'),
  response: z.looseObject({
    response: z.looseObject({
      models: z.array(
        z.looseObject({
          value: z.string(),
          displayName: z.string(),
          resolvedModel: z.string().optional(),
        })
      ),
    }),
  }),
})

export function recordedModels(name: string) {
  for (const line of readRecording(name)) {
    const listed =
      line.kind === 'out' ? ModelsListedSchema.safeParse(line.message) : null

    if (listed?.success) {
      return listed.data.response.response.models.map(model => ({
        id: model.value,
        name: model.displayName,
        resolvesTo: model.resolvedModel ?? null,
      }))
    }
  }

  throw new Error(`${name} lists no Models`)
}

export function recordedWorkingCopy(name: string) {
  const [start] = readRecording(name)

  if (start?.kind !== 'start' || !start.cwd) {
    throw new Error(`${name} names no folder`)
  }

  return start.cwd
}

function quoted(text: string) {
  return JSON.stringify(text).slice(1, -1)
}

export function inFolder(
  name: string,
  input: ToolInput | undefined,
  folder: string
) {
  const [start] = readRecording(name)

  if (!input || start?.kind !== 'start' || !start.cwd) return input

  return ToolInputSchema.parse(
    JSON.parse(
      JSON.stringify(input).replaceAll(quoted(start.cwd), quoted(folder))
    )
  )
}

const TaskStartedSchema = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('task_started'),
  task_id: z.string(),
  tool_use_id: z.string(),
  description: z.string(),
  parent_task_id: z.string().optional(),
})

const TaskUsageSchema = z.looseObject({
  type: z.literal('system'),
  subtype: z.enum(['task_progress', 'task_notification']),
  task_id: z.string(),
  usage: z.looseObject({total_tokens: z.number()}).optional(),
})

const TaskNotificationSchema = TaskUsageSchema.extend({
  subtype: z.literal('task_notification'),
  summary: z.string(),
})

const SubagentMessageSchema = z.looseObject({
  type: z.enum(['assistant', 'user']),
  agent_id: z.string(),
  message: z.looseObject({
    model: z.string().optional(),
    content: z.union([z.string(), z.array(z.unknown())]),
  }),
})

interface RecordedSubagent {
  id: string
  parentId: string | null
  toolCallId: string
  task: string
  model: string | null
  tokens: number | null
  summary: string | null
  /** Its tool calls by name, and its text, in order. */
  steps: string[]
}

function addSubagentMessage(
  subagent: RecordedSubagent,
  {type, message}: z.infer<typeof SubagentMessageSchema>
) {
  if (type !== 'assistant' || !Array.isArray(message.content)) return

  subagent.model ??= message.model ?? null

  for (const part of message.content) {
    const text = TextPartSchema.safeParse(part)
    const toolUse = ToolUsePartSchema.safeParse(part)

    if (text.success) subagent.steps.push(text.data.text)

    if (toolUse.success) subagent.steps.push(toolUse.data.name)
  }
}

function startedSubagent({
  task_id: id,
  tool_use_id: toolCallId,
  description,
  parent_task_id: parentId,
}: z.infer<typeof TaskStartedSchema>): RecordedSubagent {
  return {
    id,
    parentId: parentId ?? null,
    toolCallId,
    task: description,
    model: null,
    tokens: null,
    summary: null,
    steps: [],
  }
}

function addSubagentLine(
  subagents: Map<string, RecordedSubagent>,
  message: z.infer<typeof RecordedMessageSchema>
) {
  const started = TaskStartedSchema.safeParse(message)
  const usage = TaskUsageSchema.safeParse(message)
  const finished = TaskNotificationSchema.safeParse(message)
  const own = SubagentMessageSchema.safeParse(message)

  if (started.success) {
    subagents.set(started.data.task_id, startedSubagent(started.data))
  }

  const counted = usage.success ? subagents.get(usage.data.task_id) : undefined

  if (counted && usage.success) {
    counted.tokens = usage.data.usage?.total_tokens ?? counted.tokens
  }

  if (counted && finished.success) counted.summary = finished.data.summary

  const speaking = own.success ? subagents.get(own.data.agent_id) : undefined

  if (speaking && own.success) addSubagentMessage(speaking, own.data)
}

/** Every Subagent a recording's `claude` started, in the order it started. */
export function recordedSubagents(name: string) {
  const subagents = new Map<string, RecordedSubagent>()

  for (const line of readRecording(name)) {
    if (line.kind === 'out') addSubagentLine(subagents, line.message)
  }

  return [...subagents.values()]
}

const MainUsageSchema = z.looseObject({
  type: z.literal('stream_event'),
  parent_tool_use_id: z.null(),
  event: z.looseObject({type: z.literal('message_delta')}),
})

/** How many times the Reply's own messages report their usage. */
export function recordedUsageCount(name: string) {
  return readRecording(name).filter(
    line =>
      line.kind === 'out' && MainUsageSchema.safeParse(line.message).success
  ).length
}
