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
  /**
   * Ends the sign-in the vendor program holds, so the next session finds none.
   * Closes the sessions it keeps open first; the program itself stays.
   */
  signOut(vendorProgram: SignInRequest): Promise<void>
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
  /**
   * Reads every usage window, reported through `onUsage`. `asked` is the user's
   * ⟳ Refresh. Without it a driver may skip a read that would start a vendor
   * program of its own: Claude does, Codex reads anyway. Rejects when the read
   * fails.
   */
  readUsage(vendorProgram: SignInRequest, asked: boolean): Promise<void>
  /** Also told what each Turn brings, and the read at sign-in. */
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
   * Deletes the vendor program's own copy of each session, through its official
   * API, best-effort: a session it no longer has, or won't delete yet, is
   * skipped. Never touches the app's copy.
   */
  deleteSessions(input: {
    sessionIds: string[]
    vendorProgram: SignInRequest
  }): Promise<void>
  /**
   * The app's copy of each session was replaced: the next Reply on one resumes
   * from that copy, not from what the vendor program holds. A session a Reply
   * is writing now is left alone.
   */
  forgetSessions(input: {
    sessionIds: string[]
    vendorProgram: SignInRequest
  }): Promise<void>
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
