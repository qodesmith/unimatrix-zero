import type {PermissionMode} from '#modules/permissions/main'
import type {
  Capabilities,
  Connection,
  Model,
  SandboxAvailability,
  SignInUpdate,
  Usage,
} from '#modules/providers/main'
import type {ApprovalAnswer, ReplyEvent} from '#modules/turns/main'
import type {SignInRequest} from './sign-in-request'

import {HostAttachmentSchema} from '#modules/attachments/main'
import {McpServerConfigSchema} from '#modules/mcp-servers/main'
import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {
  CapabilitiesSchema,
  McpServerStatusEvent,
  ModelSchema,
  SandboxAvailabilitySchema,
  SignInUpdateSchema,
} from '#modules/providers/main'
import {CompactionSettingsSchema} from '#modules/settings/main'
import {SkillConfigSchema} from '#modules/skills/main'
import {TreeToolsSchema} from '#modules/tools/main'
import {
  ApprovalAnswerSchema,
  ChangedFileSchema,
  ReplyEventSchema,
  ReplyPartSchema,
  SubagentSchema,
} from '#modules/turns/main'
import {z} from 'zod'

import {
  SessionStoreRequestSchema,
  SessionStoreValueSchema,
} from './session-store'
import {SignInRequestSchema} from './sign-in-request'

export * from './session-store'

export type {SignInRequest} from './sign-in-request'

export const SessionRefSchema = z.strictObject({
  sessionId: z.string(),
  messageId: z.string().nullable(),
})

export type SessionRef = z.infer<typeof SessionRefSchema>

export const SessionCutSchema = SessionRefSchema.extend({
  type: z.literal('cut'),
  keepThrough: z.string().nullable(),
  dropFrom: z.string().nullable(),
})

export type SessionCut = z.infer<typeof SessionCutSchema>

export const DeletionCutSchema = SessionCutSchema.extend({
  dropFrom: z.string(),
})

export type DeletionCut = z.infer<typeof DeletionCutSchema>

export const ReplySessionSchema = z.discriminatedUnion('type', [
  SessionRefSchema.extend({type: z.literal('continue')}),
  SessionRefSchema.extend({
    type: z.literal('fork'),
    /**
     * Set when the session compacted after `messageId`: served whole, it no
     * longer reaches it.
     */
    servedThrough: z.string().min(1).optional(),
  }),
  SessionRefSchema.extend({type: z.literal('rewind')}),
  SessionCutSchema,
])

export type ReplySession = z.infer<typeof ReplySessionSchema>

export const HostChangedFileSchema = ChangedFileSchema.omit({size: true})

export type HostChangedFile = z.infer<typeof HostChangedFileSchema>

export const ThreadSchema = z.array(
  z.strictObject({
    prompt: z.string(),
    attachments: z.array(HostAttachmentSchema),
    userEdit: z.array(HostChangedFileSchema).min(1).optional(),
    reply: z.array(ReplyPartSchema),
    /** Replayed as plain text in place of the calls that started them. */
    subagents: z.array(
      SubagentSchema.pick({toolCallId: true, task: true, result: true})
    ),
    label: z.string().min(1).nullable(),
  })
)

export type Thread = z.infer<typeof ThreadSchema>

export function replyLabel(name: string) {
  return `[Reply written by ${name}]`
}

const UuidPartsSchema = z.templateLiteral([
  z.string(),
  '-',
  z.string(),
  '-',
  z.string(),
  '-',
  z.string(),
  '-',
  z.string(),
])

export const ReplyRequestSchema = z.strictObject({
  treeId: z.uuid(),
  replyId: z.uuid(),
  model: z.string().min(1),
  systemPrompt: z.string(),
  prompt: z.strictObject({
    text: z.string(),
    attachments: z.array(HostAttachmentSchema),
    /** Hand edits since the last Reply ran in the Working copy. */
    userEdit: z.array(HostChangedFileSchema).min(1).optional(),
    messageId: z.uuid().pipe(UuidPartsSchema),
  }),
  vendorProgram: SignInRequestSchema,
  workingCopy: z.string().min(1),
  session: ReplySessionSchema.nullable(),
  thread: ThreadSchema,
  /**
   * The Subagents of this Provider's Replies on the Thread, nested ones too:
   * Codex keeps each one's rollout apart from its Reply's session.
   */
  subagentIds: z.array(z.string().min(1)),
  compactionSettings: CompactionSettingsSchema,
  /** Codex keeps a thread's first System prompt for good; Claude ignores this. */
  systemPromptChanged: z.boolean(),
  tools: TreeToolsSchema,
  /** Only the servers switched on in the Tree, each passed under its id. */
  mcpServers: z.array(McpServerConfigSchema),
  /** Only the Skills switched on in the Tree, one per name. */
  skills: z.array(SkillConfigSchema),
  /**
   * Every library Skill folder and Plugin Skill, on in some Tree or not: Codex
   * takes one list for all its threads, and off-rules keep each to its own.
   */
  skillRoots: z.array(z.string().min(1)),
  permissionMode: PermissionModeSchema,
  hiddenFolders: z.array(z.string().min(1)),
  /**
   * A Tree's first Working copy is `<treesFolder>/<treeId>`, and its others
   * are inside `<workingCopiesFolder>/<treeId>`.
   */
  treesFolder: z.string().min(1),
  workingCopiesFolder: z.string().min(1),
  /** Another Branch's Working copy unless it is `workingCopy`. */
  linkedFolder: z.string().min(1).optional(),
  /** Hard links to each Tree's attachments; `own` is this Tree's in `all`. */
  attachmentFolders: z.strictObject({
    own: z.string().min(1),
    all: z.string().min(1),
  }),
  grants: z.array(ApprovalGrantSchema),
})

export type ReplyRequest = z.infer<typeof ReplyRequestSchema>

export const ReplyRecordedMessage = z.strictObject({
  type: z.literal('REPLY_RECORDED'),
  treeId: z.uuid(),
  replyId: z.uuid(),
  model: z.string().min(1),
  session: SessionRefSchema.extend({messageId: z.string()}),
})

export type ReplyRecorded = z.infer<typeof ReplyRecordedMessage>

/** The session holds the Prompt as `messageId` even if the Reply never ends. */
export const PromptRecordedMessage = z.strictObject({
  type: z.literal('PROMPT_RECORDED'),
  treeId: z.uuid(),
  replyId: z.uuid(),
  session: SessionRefSchema.extend({messageId: z.string()}),
})

export type PromptRecorded = z.infer<typeof PromptRecordedMessage>

export const PromptDroppedMessage = z.strictObject({
  type: z.literal('PROMPT_DROPPED'),
  treeId: z.uuid(),
  replyId: z.uuid(),
})

export type PromptDropped = z.infer<typeof PromptDroppedMessage>

export const SessionCutMessage = z.strictObject({
  type: z.literal('SESSION_CUT'),
  treeId: z.uuid(),
  replyId: z.uuid(),
  dropFrom: z.string(),
})

export type SessionCutReport = z.infer<typeof SessionCutMessage>

export type StartReplyEvent =
  | ReplyEvent
  | PromptRecorded
  | PromptDropped
  | ReplyRecorded

const replyEventTypes = new Set<StartReplyEvent['type']>(
  ReplyEventSchema.options.map(option => option.shape.type.value)
)

export function isReplyEvent(event: StartReplyEvent): event is ReplyEvent {
  return replyEventTypes.has(event.type)
}

export const McpSignInRequestSchema = z.strictObject({
  server: McpServerConfigSchema,
  vendorProgram: SignInRequestSchema,
})

export type McpSignInRequest = z.infer<typeof McpSignInRequestSchema>

export const McpCheckRequestSchema = z.strictObject({
  servers: z.array(McpServerConfigSchema).min(1),
  vendorProgram: SignInRequestSchema,
})

export type McpCheckRequest = z.infer<typeof McpCheckRequestSchema>

/** A host knows its own Provider: main adds it. */
export const HostMcpServerStatusMessage = McpServerStatusEvent.omit({
  provider: true,
})

export type HostMcpServerStatus = z.infer<typeof HostMcpServerStatusMessage>

export const OneShotRequestSchema = z.strictObject({
  model: z.string().min(1),
  prompt: z.string().min(1),
  vendorProgram: SignInRequestSchema,
  /**
   * Asked inside a copy of this Provider session, made at `messageId` and
   * thrown away after: the session itself is never changed. With none, a fresh
   * session with no tools.
   */
  fork: SessionRefSchema.extend({
    messageId: z.string(),
    /** As on a Reply's fork: set when the session compacted after `messageId`. */
    servedThrough: z.string().min(1).optional(),
    /** As on `ReplyRequest`: Codex writes their rollouts back too. */
    subagentIds: z.array(z.string().min(1)),
  }).optional(),
  /** Sends the answer as it's written, in `ONE_SHOT_TEXT` messages. */
  stream: z.boolean().optional(),
})

export type OneShotRequest = z.infer<typeof OneShotRequestSchema>

export interface ProviderDriver {
  readonly capabilities: Capabilities
  readConnection(): Promise<Connection>
  signIn(request: SignInRequest): AsyncIterable<SignInUpdate>
  signInPageOpened(): void
  submitSignInCode(code: string): void
  cancelSignIn(): void
  listModels(vendorProgram: SignInRequest): Promise<Model[]>
  onModelsChanged(listener: (models: Model[]) => void): void
  /**
   * Also run before each session, whose result reaches the same listeners with
   * the mode of the Reply it runs for.
   */
  probeSandbox(
    vendorProgram: SignInRequest,
    replyMode?: PermissionMode
  ): Promise<SandboxAvailability>
  onSandboxProbed(listener: (probed: SandboxProbed) => void): void
  smallestModel(): Promise<string | null>
  readUsage(): Promise<Usage>
  /** Ends with `RUN_FINISHED`, even after `stop`. */
  startReply(request: ReplyRequest): AsyncIterable<StartReplyEvent>
  stop(replyId: string): Promise<void>
  answerApproval(approvalId: string, answer: ApprovalAnswer): Promise<void>
  forkSession(input: {
    session: SessionRef
    atMessageId: string
  }): Promise<SessionRef>
  /**
   * True once the session no longer holds `dropFrom`; false when the cut waits
   * for the next Reply.
   */
  cutSession(input: {
    session: DeletionCut
    vendorProgram: SignInRequest
  }): Promise<boolean>
  /**
   * Once `signal` aborts, a driver still waiting ends its vendor program.
   * `onText` gets the answer as it's written; the result is the whole of it.
   */
  runOneShot(
    input: OneShotRequest,
    signal: AbortSignal,
    onText?: (delta: string) => void
  ): Promise<string>
  /** Resolves once the vendor program holds the server's tokens. */
  mcpSignIn(
    request: McpSignInRequest,
    openPage: (url: string) => void,
    signal: AbortSignal
  ): Promise<void>
  /** Starts the vendor program with no Prompt; resolves once it has stopped. */
  checkMcpServers(request: McpCheckRequest): Promise<void>
  onMcpServerStatus(listener: (status: HostMcpServerStatus) => void): void
}

export const HostCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('reply.start'), request: ReplyRequestSchema}),
  z.strictObject({type: z.literal('reply.stop'), replyId: z.uuid()}),
  z.strictObject({
    type: z.literal('approval.answer'),
    approvalId: z.string(),
    answer: ApprovalAnswerSchema,
  }),
  z.strictObject({
    type: z.literal('session.cut'),
    treeId: z.uuid(),
    replyId: z.uuid(),
    session: DeletionCutSchema,
    vendorProgram: SignInRequestSchema,
  }),
  z.strictObject({
    type: z.literal('one-shot.run'),
    requestId: z.string().min(1),
    request: OneShotRequestSchema,
  }),
  z.strictObject({
    type: z.literal('one-shot.cancel'),
    requestId: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('sign-in.start'),
    request: SignInRequestSchema,
  }),
  z.strictObject({type: z.literal('sign-in.page-opened')}),
  /** Sent to each host it starts, once main has read the login shell. */
  z.strictObject({
    type: z.literal('login-shell.path'),
    path: z.string().min(1).nullable(),
  }),
  z.strictObject({
    type: z.literal('mcp.sign-in'),
    requestId: z.string().min(1),
    request: McpSignInRequestSchema,
  }),
  z.strictObject({
    type: z.literal('mcp.sign-in-cancel'),
    requestId: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('mcp.check'),
    request: McpCheckRequestSchema,
  }),
  z.strictObject({type: z.literal('sign-in.code'), code: z.string()}),
  z.strictObject({type: z.literal('sign-in.cancel')}),
  z.strictObject({
    type: z.literal('models.list'),
    vendorProgram: SignInRequestSchema,
  }),
  z.strictObject({
    type: z.literal('sandbox.probe'),
    vendorProgram: SignInRequestSchema,
  }),
  z.strictObject({
    type: z.literal('session-store.result'),
    requestId: z.string(),
    outcome: z.discriminatedUnion('ok', [
      z.strictObject({ok: z.literal(true), value: SessionStoreValueSchema}),
      z.strictObject({ok: z.literal(false), message: z.string()}),
    ]),
  }),
])

export type HostCommand = z.infer<typeof HostCommandSchema>

export const HostReadyMessage = z.strictObject({
  type: z.literal('HOST_READY'),
  smallestModel: z.string().min(1).nullable(),
  capabilities: CapabilitiesSchema,
})

export const HostModelsChangedMessage = z.strictObject({
  type: z.literal('MODELS_CHANGED'),
  models: z.array(ModelSchema),
})

export const SandboxProbedMessage = z.strictObject({
  type: z.literal('SANDBOX_PROBED'),
  sandbox: SandboxAvailabilitySchema,
  /** Only on the probe a Reply runs before its session (ADR 0018). */
  replyMode: PermissionModeSchema.optional(),
})

export type SandboxProbed = Omit<z.infer<typeof SandboxProbedMessage>, 'type'>

export const OneShotFinishedMessage = z.strictObject({
  type: z.literal('ONE_SHOT_FINISHED'),
  requestId: z.string().min(1),
  outcome: z.discriminatedUnion('ok', [
    z.strictObject({ok: z.literal(true), text: z.string()}),
    z.strictObject({ok: z.literal(false), message: z.string()}),
  ]),
})

export type OneShotFinished = z.infer<typeof OneShotFinishedMessage>

/** Only for a request with `stream` set. */
export const OneShotTextMessage = z.strictObject({
  type: z.literal('ONE_SHOT_TEXT'),
  requestId: z.string().min(1),
  delta: z.string().min(1),
})

export const McpSignInPageMessage = z.strictObject({
  type: z.literal('MCP_SIGN_IN_PAGE'),
  requestId: z.string().min(1),
  url: z.url(),
})

export const McpSignInFinishedMessage = z.strictObject({
  type: z.literal('MCP_SIGN_IN_FINISHED'),
  requestId: z.string().min(1),
  outcome: z.discriminatedUnion('ok', [
    z.strictObject({ok: z.literal(true)}),
    z.strictObject({ok: z.literal(false), message: z.string()}),
  ]),
})

export type McpSignInFinished = z.infer<typeof McpSignInFinishedMessage>

export const SessionStoreMessage = z.strictObject({
  type: z.literal('SESSION_STORE'),
  requestId: z.string(),
  request: SessionStoreRequestSchema,
})

export const HostMessageSchema = z.discriminatedUnion('type', [
  HostReadyMessage,
  HostModelsChangedMessage,
  SandboxProbedMessage,
  ReplyEventSchema,
  PromptRecordedMessage,
  PromptDroppedMessage,
  ReplyRecordedMessage,
  SessionCutMessage,
  OneShotFinishedMessage,
  OneShotTextMessage,
  SignInUpdateSchema,
  SessionStoreMessage,
  HostMcpServerStatusMessage,
  McpSignInPageMessage,
  McpSignInFinishedMessage,
])

export type HostMessage = z.infer<typeof HostMessageSchema>
