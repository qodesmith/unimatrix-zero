import type {PermissionMode} from '#modules/permissions/main'
import type {
  Capabilities,
  Connection,
  Model,
  SandboxAvailability,
  SignInUpdate,
  UsageReport,
} from '#modules/providers/main'
import type {ApprovalAnswer} from '#modules/turns/main'
import type {
  DeletionCut,
  ReplyRequest,
  SandboxProbed,
  SessionRef,
  StartReplyEvent,
} from './main'
import type {
  HostMcpServerStatus,
  McpCheckRequest,
  McpSignInRequest,
} from './mcp'
import type {OneShotRequest} from './one-shot'
import type {SignInRequest} from './sign-in-request'

export interface ProviderDriver {
  readonly capabilities: Capabilities
  readConnection(): Promise<Connection>
  signIn(request: SignInRequest): AsyncIterable<SignInUpdate>
  signInPageOpened(): void
  submitSignInCode(code: string): void
  cancelSignIn(): void
  signOut(vendorProgram: SignInRequest): Promise<void>
  listModels(vendorProgram: SignInRequest): Promise<Model[]>
  onModelsChanged(listener: (models: Model[]) => void): void
  probeSandbox(
    vendorProgram: SignInRequest,
    replyMode?: PermissionMode
  ): Promise<SandboxAvailability>
  onSandboxProbed(listener: (probed: SandboxProbed) => void): void
  smallestModel(): Promise<string | null>
  /**
   * Reports through `onUsage`, and rejects when the read fails. Unless the user
   * `asked`, a driver may skip a read that would start a vendor program.
   */
  readUsage(vendorProgram: SignInRequest, asked: boolean): Promise<void>
  onUsage(listener: (report: UsageReport) => void): void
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
    subagentIds: string[]
    vendorProgram: SignInRequest
  }): Promise<boolean>
  /**
   * Best-effort, through the vendor's official API: skips a session it no
   * longer has or won't delete yet. Never touches the app's copy.
   */
  deleteSessions(input: {
    sessionIds: string[]
    vendorProgram: SignInRequest
  }): Promise<void>
  /**
   * The app's copy of each session was replaced: the next Reply resumes from
   * it, not from the vendor program's. Skips a session a Reply is writing now.
   */
  forgetSessions(input: {
    sessionIds: string[]
    vendorProgram: SignInRequest
  }): Promise<void>
  runOneShot(
    input: OneShotRequest,
    signal: AbortSignal,
    onText?: (delta: string) => void
  ): Promise<string>
  mcpSignIn(
    request: McpSignInRequest,
    openPage: (url: string) => void,
    signal: AbortSignal
  ): Promise<void>
  checkMcpServers(request: McpCheckRequest): Promise<void>
  onMcpServerStatus(listener: (status: HostMcpServerStatus) => void): void
}
