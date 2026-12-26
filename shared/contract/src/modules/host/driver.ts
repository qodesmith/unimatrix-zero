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
  readUsage(vendorProgram: SignInRequest, asked: boolean): Promise<void>
  onUsage(listener: (report: UsageReport) => void): void
  startReply(request: ReplyRequest): AsyncIterable<StartReplyEvent>
  stop(replyId: string): Promise<void>
  answerApproval(approvalId: string, answer: ApprovalAnswer): Promise<void>
  forkSession(input: {
    session: SessionRef
    atMessageId: string
  }): Promise<SessionRef>
  cutSession(input: {
    session: DeletionCut
    subagentIds: string[]
    vendorProgram: SignInRequest
  }): Promise<boolean>
  deleteSessions(input: {
    sessionIds: string[]
    vendorProgram: SignInRequest
  }): Promise<void>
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
