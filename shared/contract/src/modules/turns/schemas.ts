import {AttachmentSchema} from '#modules/attachments/main'
import {EmptyDrivesSchema, ProviderIdSchema} from '#modules/providers/main'
import {z} from 'zod'

export const ChangedFileSchema = z.strictObject({
  path: z.string().min(1),
  change: z.enum(['created', 'edited', 'deleted']),
  size: z.number().int().nonnegative().nullable(),
})

export type ChangedFile = z.infer<typeof ChangedFileSchema>

export const UserEditSchema = z.array(ChangedFileSchema)

export const PromptSchema = z.strictObject({
  id: z.uuid(),
  treeId: z.uuid(),
  parentReplyId: z.uuid().nullable(),
  text: z.string(),
  attachments: z.array(AttachmentSchema),
  /** The User edit caught as the Prompt was sent: empty with none. */
  userEdit: UserEditSchema,
  createdAt: z.iso.datetime(),
})

export type Prompt = z.infer<typeof PromptSchema>

export const TextPartSchema = z.strictObject({
  type: z.literal('text'),
  text: z.string(),
})

export const ToolCallPartSchema = z.strictObject({
  type: z.literal('tool-call'),
  toolCallId: z.string(),
  toolName: z.string(),
  args: z.string(),
  result: z
    .strictObject({content: z.string(), isError: z.boolean()})
    .nullable(),
  notVersionedPaths: z.array(z.string().min(1)).min(1).optional(),
})

export const ReplyPartSchema = z.discriminatedUnion('type', [
  TextPartSchema,
  ToolCallPartSchema,
])

export type ReplyPart = z.infer<typeof ReplyPartSchema>

export const ReplyStatusSchema = z.enum([
  'streaming',
  'complete',
  'stopped',
  'failed',
  'interrupted',
])

export type ReplyStatus = z.infer<typeof ReplyStatusSchema>

const FinishedStatusSchema = ReplyStatusSchema.exclude(['streaming'])

/**
 * Why a Reply failed. On a stopped Reply, the app's own reason for stopping it:
 * `provider-removed` or `provider-signed-out`.
 */
export const RunFailureSchema = z.strictObject({
  code: z.enum([
    'connection-lost',
    'limit-reached',
    'program-crashed',
    'disk-full',
    'host-crashed',
    'host-unreachable',
    'driver-error',
    'provider-error',
    'too-long',
    'needs-app-update',
    'fake-failure',
    'working-copy-failed',
    'signed-out',
    'org-not-allowed',
    'account-on-hold',
    'needs-verification',
    /** Its files are missing, damaged or can't run. */
    'program-wont-start',
    'provider-removed',
    'provider-signed-out',
  ]),
  message: z.string(),
  resetsAt: z.iso.datetime().optional(),
  promptChars: z.number().int().nonnegative().optional(),
  maxPromptChars: z.number().int().nonnegative().optional(),
})

export type RunFailure = z.infer<typeof RunFailureSchema>

export const SubagentStatusSchema = z.enum([
  'running',
  'complete',
  'stopped',
  'failed',
])

export type SubagentStatus = z.infer<typeof SubagentStatusSchema>

/** What a Reply keeps of a Subagent once its stream is gone. */
export const SubagentSchema = z.strictObject({
  id: z.string(),
  /** The Subagent that started it; null for one the Reply itself started. */
  parentId: z.string().nullable(),
  /** The call that started it: the Reply's content shows the block there. */
  toolCallId: z.string().nullable(),
  /** Null where the Provider keeps the task unreadable, as Codex does. */
  task: z.string().nullable(),
  model: z.string().nullable(),
  status: SubagentStatusSchema,
  /** Its own session's; never part of the Reply's Context size. */
  tokens: z.number().int().nonnegative().nullable(),
  result: z.string().nullable(),
})

export type Subagent = z.infer<typeof SubagentSchema>

export const SubagentsSchema = z.array(SubagentSchema)

export const ReplyProgressSchema = z.strictObject({
  status: ReplyStatusSchema,
  content: z.array(ReplyPartSchema),
  contextSize: z.number().int().nonnegative().nullable(),
  contextWindow: z.number().int().positive().nullable(),
  failure: RunFailureSchema.nullable(),
  compacted: z.boolean(),
  rebuilt: z.boolean(),
  subagents: SubagentsSchema,
})

export type ReplyProgress = z.infer<typeof ReplyProgressSchema>

export const ReplySchema = z.strictObject({
  ...ReplyProgressSchema.shape,
  id: z.uuid(),
  treeId: z.uuid(),
  promptId: z.uuid(),
  provider: ProviderIdSchema,
  model: z.string(),
  systemPromptId: z.uuid(),
  files: z.array(ChangedFileSchema),
  filesNotSaved: z.literal(true).optional(),
  createdAt: z.iso.datetime(),
})

export type Reply = z.infer<typeof ReplySchema>

export const StreamingReplySchema = z.strictObject({
  ...ReplyProgressSchema.shape,
  treeId: z.uuid(),
  replyId: z.uuid(),
})

export type StreamingReply = z.infer<typeof StreamingReplySchema>

const replyIds = {
  treeId: z.uuid(),
  replyId: z.uuid(),
}

const replyEvent = {
  ...replyIds,
  subagentId: z.string().optional(),
}

export const RunStartedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('RUN_STARTED'),
})

export const TextDeltaEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TEXT_DELTA'),
  delta: z.string(),
})

export const TextReplaceEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TEXT_REPLACE'),
  text: z.string(),
})

export const ContentCutBackEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('CONTENT_CUT_BACK'),
  toolCallId: z.string(),
  text: z.string(),
})

export const ReasoningDeltaEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('REASONING_DELTA'),
  delta: z.string(),
})

export const ToolCallStartEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TOOL_CALL_START'),
  toolCallId: z.string(),
  toolName: z.string(),
})

export const ToolCallArgsEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TOOL_CALL_ARGS'),
  toolCallId: z.string(),
  delta: z.string(),
})

export const ToolCallEndEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TOOL_CALL_END'),
  toolCallId: z.string(),
})

export const ToolResultEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TOOL_RESULT'),
  toolCallId: z.string(),
  content: z.string(),
  isError: z.boolean(),
})

export const ToolCallNotVersionedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TOOL_CALL_NOT_VERSIONED'),
  toolCallId: z.string(),
  paths: ToolCallPartSchema.shape.notVersionedPaths.unwrap(),
})

export const ApprovalActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('edit'),
    paths: z.array(z.string().min(1)).min(1),
    inTreeFiles: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('command'),
    command: z.string(),
    outsideSandbox: z.literal(true).optional(),
    credentialsDenied: z.literal(true).optional(),
    asksAdminPassword: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal('host'),
    host: z.string().min(1),
    fromCommand: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal('mcp-tool'),
    server: z.string(),
    tool: z.string(),
  }),
  z.strictObject({kind: z.literal('tool'), name: z.string().min(1)}),
])

export type ApprovalAction = z.infer<typeof ApprovalActionSchema>

export const ApprovalAnswerSchema = z.enum([
  'allow-once',
  'always-allow',
  'deny',
])

export type ApprovalAnswer = z.infer<typeof ApprovalAnswerSchema>

export const ApprovalRequestedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('APPROVAL_REQUESTED'),
  approvalId: z.string(),
  toolCallId: z.string().optional(),
  action: ApprovalActionSchema,
})

export const ApprovalResolvedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('APPROVAL_RESOLVED'),
  approvalId: z.string(),
  answer: ApprovalAnswerSchema,
})

/**
 * `asksPassword` is false on Windows, where UAC asks next. The password never
 * appears in an event.
 */
export const AdminAskRequestedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('ADMIN_ASK_REQUESTED'),
  askId: z.string(),
  command: z.string(),
  asksPassword: z.boolean(),
  /** Set when the password given for this command before was wrong. */
  again: z.boolean().optional(),
})

export const AdminAskResolvedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('ADMIN_ASK_RESOLVED'),
  askId: z.string(),
  answer: z.enum(['allowed', 'denied']),
})

export const ReviewStartedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('REVIEW_STARTED'),
  reviewId: z.string(),
  toolCallId: z.string().optional(),
  action: ApprovalActionSchema,
})

export const ReviewFinishedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('REVIEW_FINISHED'),
  reviewId: z.string(),
  decision: z.enum(['approved', 'declined', 'unanswered']),
  reason: z.string().nullable(),
})

export const SubagentStartedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('SUBAGENT_STARTED'),
  subagentId: z.string(),
  parentSubagentId: z.string().optional(),
  toolCallId: z.string().optional(),
  task: z.string().nullable(),
  model: z.string().nullable(),
})

export const SubagentUpdatedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('SUBAGENT_UPDATED'),
  subagentId: z.string(),
  model: z.string().optional(),
  tokens: z.number().int().nonnegative().optional(),
  /** A finished Subagent given another turn runs again, its answer to come. */
  status: z.literal('running').optional(),
})

export const SubagentFinishedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('SUBAGENT_FINISHED'),
  subagentId: z.string(),
  status: SubagentStatusSchema.exclude(['running']),
  result: z.string().nullable(),
  tokens: z.number().int().nonnegative().optional(),
})

export const FilesChangedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('FILES_CHANGED'),
  files: z.array(ChangedFileSchema).min(1),
})

export const FilesNotSavedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('FILES_NOT_SAVED'),
})

export const UserEditedEvent = z.strictObject({
  type: z.literal('USER_EDITED'),
  treeId: z.uuid(),
  promptId: z.uuid(),
  files: z.array(ChangedFileSchema).min(1),
})

/** Something changed in a watched Working copy, by anyone. */
export const FolderChangedEvent = z.strictObject({
  type: z.literal('FOLDER_CHANGED'),
  treeId: z.uuid(),
})

const tokenCount = z.number().int().nonnegative()

export const TokensEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('TOKENS'),
  inputTokens: tokenCount,
  outputTokens: tokenCount,
  contextSize: tokenCount,
  contextWindow: z.number().int().positive().optional(),
})

export const ContextCompactedEvent = z.strictObject({
  ...replyEvent,
  type: z.literal('CONTEXT_COMPACTED'),
  sessionId: z.string(),
  boundaryId: z.string().nullable(),
})

export const SessionRebuiltEvent = z.strictObject({
  ...replyIds,
  type: z.literal('SESSION_REBUILT'),
})

export const ReconnectingEvent = z.strictObject({
  ...replyIds,
  type: z.literal('RECONNECTING'),
  busy: z.boolean(),
})

/** A command the user let out of the Sandbox never ran: a drive was empty. */
export const OutsideSandboxBlockedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('OUTSIDE_SANDBOX_BLOCKED'),
  provider: ProviderIdSchema,
  emptyDrives: EmptyDrivesSchema,
})

export const RunFinishedEvent = z.strictObject({
  ...replyIds,
  type: z.literal('RUN_FINISHED'),
  status: FinishedStatusSchema,
  failure: RunFailureSchema.optional(),
  contextWindow: z.number().int().positive().optional(),
})

export const ReplyEventSchema = z.discriminatedUnion('type', [
  RunStartedEvent,
  TextDeltaEvent,
  TextReplaceEvent,
  ContentCutBackEvent,
  ReasoningDeltaEvent,
  ToolCallStartEvent,
  ToolCallArgsEvent,
  ToolCallEndEvent,
  ToolResultEvent,
  ToolCallNotVersionedEvent,
  ApprovalRequestedEvent,
  ApprovalResolvedEvent,
  AdminAskRequestedEvent,
  AdminAskResolvedEvent,
  ReviewStartedEvent,
  ReviewFinishedEvent,
  SubagentStartedEvent,
  SubagentUpdatedEvent,
  SubagentFinishedEvent,
  TokensEvent,
  ContextCompactedEvent,
  SessionRebuiltEvent,
  ReconnectingEvent,
  OutsideSandboxBlockedEvent,
  RunFinishedEvent,
])

export type ReplyEvent = z.infer<typeof ReplyEventSchema>
