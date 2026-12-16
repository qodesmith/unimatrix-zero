import {McpServerIdSchema} from '#modules/mcp-servers/main'
import {z} from 'zod'

export const ProviderIdSchema = z.enum(['claude', 'chatgpt'])

export type ProviderId = z.infer<typeof ProviderIdSchema>

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
}

export const CapabilitiesSchema = z.strictObject({
  pdfAttachments: z.boolean(),
  mcpOAuth: z.boolean(),
  sseMcp: z.boolean(),
  sessionFromTranscript: z.boolean(),
})

export type Capabilities = z.infer<typeof CapabilitiesSchema>

export const ModelSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  isDefault: z.boolean(),
  resolvesTo: z.string().min(1).nullable(),
  needsAppUpdate: z.boolean(),
})

export type Model = z.infer<typeof ModelSchema>

export function findModel(models: Model[], id: string) {
  const resolved = models.filter(model => model.resolvesTo === id)

  return (
    models.find(model => model.id === id) ??
    resolved.find(model => !model.isDefault) ??
    resolved[0] ??
    null
  )
}

export function modelName(models: Model[], id: string) {
  return findModel(models, id)?.name ?? id
}

export function concreteOf(model: Model) {
  return model.resolvesTo ?? model.id
}

export function concreteId(models: Model[], id: string) {
  const listed = models.find(model => model.id === id)

  return listed ? concreteOf(listed) : id
}

/**
 * A Prompt's `model` is always concrete, but a Retry resends the failed Reply's
 * recorded one, which an older row may hold as an alias or `default`.
 */
export const ModelChoiceSchema = z.strictObject({
  provider: ProviderIdSchema,
  model: z.string().min(1),
})

export type ModelChoice = z.infer<typeof ModelChoiceSchema>

export const AccountSchema = z.strictObject({
  email: z.string(),
  plan: z.string(),
})

export type Account = z.infer<typeof AccountSchema>

export const ConnectionSchema = z.discriminatedUnion('status', [
  z.strictObject({status: z.literal('signed-in'), account: AccountSchema}),
  z.strictObject({status: z.literal('signed-out')}),
])

export type Connection = z.infer<typeof ConnectionSchema>

export const UsageWindowSchema = z.strictObject({
  /**
   * Which of the Provider's limits it is, the same in every report, so a report
   * that carries only some windows replaces just those.
   */
  id: z.string().min(1),
  /** Its length, which names it; null when the Provider doesn't say. */
  minutes: z.int().positive().nullable(),
  /**
   * The one Model it limits, as the Provider names it ("Fable"); null for a
   * window that limits every Model.
   */
  model: z.string().min(1).nullable(),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.iso.datetime().nullable(),
})

export type UsageWindow = z.infer<typeof UsageWindowSchema>

/** What a Provider host reports: a full read, or what a Turn brought. */
export const UsageReportSchema = z.strictObject({
  windows: z.array(UsageWindowSchema),
  /** Carries only the windows it names: the rest keep their last figure. */
  partial: z.boolean(),
  /** A plan limit is reached and Replies now spend usage credits. */
  onCredits: z.boolean(),
  /**
   * False once the Provider can't be read on demand, only from what its Turns
   * bring: Claude without its experimental read.
   */
  readable: z.boolean(),
})

export type UsageReport = z.infer<typeof UsageReportSchema>

export const UsageSchema = UsageReportSchema.omit({partial: true}).extend({
  updatedAt: z.iso.datetime(),
})

export type Usage = z.infer<typeof UsageSchema>

/** Only picks which notice the user sees (ADR 0018). */
export const SandboxOffReasonSchema = z.enum([
  /**
   * Claude on native Windows, and Codex on a Windows Server below MXC's minimum
   * build: no step the user can take brings it.
   */
  'not-on-this-platform',
  /** Codex on Windows 11 below MXC's minimum build. */
  'update-windows',
  /** Codex on Windows 10, which MXC never comes to. */
  'update-to-windows-11',
  /**
   * Codex on Windows with a network drive, or a disc in a drive: MXC can't
   * open it, and then refuses every command.
   */
  'drive-out-of-reach',
  'helpers-missing',
  /** Ubuntu's `kernel.apparmor_restrict_unprivileged_userns`. */
  'blocked-by-apparmor',
  'blocked',
])

export type SandboxOffReason = z.infer<typeof SandboxOffReasonSchema>

/**
 * Codex on Windows: drive letters with nothing in them, such as a disc drive
 * with no disc. MXC refuses a command let out of the Sandbox while one is there
 * (ADR 0018).
 */
export const EmptyDrivesSchema = z.array(z.string()).nonempty()

export type EmptyDrives = z.infer<typeof EmptyDrivesSchema>

function drivesListed(drives: EmptyDrives) {
  const last = drives.at(-1)
  const before = drives.slice(0, -1).join(', ')

  return before === '' ? `${last}` : `${before} and ${last}`
}

/** `Drive D: has nothing in it`, or `Drives D: and E: have nothing in them`. */
export function emptyDrivesSentence(emptyDrives: EmptyDrives) {
  const drives = drivesListed(emptyDrives)

  return emptyDrives.length === 1
    ? `Drive ${drives} has nothing in it`
    : `Drives ${drives} have nothing in them`
}

/**
 * Whether the Provider's program can run commands inside its Sandbox on this
 * computer (ADR 0018).
 */
export const SandboxAvailabilitySchema = z.discriminatedUnion('available', [
  z.strictObject({
    available: z.literal(true),
    emptyDrives: EmptyDrivesSchema.optional(),
  }),
  z.strictObject({available: z.literal(false), reason: SandboxOffReasonSchema}),
])

export type SandboxAvailability = z.infer<typeof SandboxAvailabilitySchema>

export const DownloadProgressSchema = z.strictObject({
  receivedBytes: z.int().min(0),
  totalBytes: z.int().min(0),
})

export type DownloadProgress = z.infer<typeof DownloadProgressSchema>

/**
 * Its vendor program won't start: its files are missing, damaged or can't run.
 * Downloading it again replaces them.
 */
export const ProgramTroubleSchema = z.discriminatedUnion('state', [
  z.strictObject({state: z.literal('wont-start')}),
  z.strictObject({
    state: z.literal('downloading'),
    progress: DownloadProgressSchema.nullable(),
  }),
  z.strictObject({state: z.literal('download-failed'), message: z.string()}),
  /** A fresh copy didn't start either, or its host still kept crashing. */
  z.strictObject({state: z.literal('still-wont-start')}),
])

export type ProgramTrouble = z.infer<typeof ProgramTroubleSchema>

export const ProviderStatusSchema = z.strictObject({
  provider: ProviderIdSchema,
  status: z.enum([
    'not-connected',
    'starting',
    'ready',
    'restarting',
    'signed-out',
    'failed',
  ]),
  account: AccountSchema.nullable(),
  /** Null while disconnected, and until its host has started once this launch. */
  capabilities: CapabilitiesSchema.nullable(),
  /** Null while disconnected, and until its host has probed this launch. */
  sandbox: SandboxAvailabilitySchema.nullable(),
  /**
   * Null unless `status` is `signed-out`: the sign-in expired, or the user
   * ended it.
   */
  signedOutBy: z.enum(['expiry', 'user']).nullable(),
  /** Null while its vendor program starts, or nothing has tried it this launch. */
  program: ProgramTroubleSchema.nullable(),
})

export type ProviderStatus = z.infer<typeof ProviderStatusSchema>

export const ProviderStatusEvent = ProviderStatusSchema.extend({
  type: z.literal('PROVIDER_STATUS'),
})

export const UsageUpdatedEvent = z.strictObject({
  type: z.literal('USAGE_UPDATED'),
  provider: ProviderIdSchema,
  /** Null once the Provider is removed, or another account signs in to it. */
  usage: UsageSchema.nullable(),
})

export const McpServerStatusEvent = z.strictObject({
  type: z.literal('MCP_SERVER_STATUS'),
  provider: ProviderIdSchema,
  serverId: McpServerIdSchema,
  status: z.enum(['pending', 'connected', 'needs-sign-in', 'failed']),
  message: z.string().min(1).optional(),
})

export type McpServerStatus = z.infer<typeof McpServerStatusEvent>

export const ModelsChangedEvent = z.strictObject({
  type: z.literal('MODELS_CHANGED'),
  provider: ProviderIdSchema,
  models: z.array(ModelSchema),
})

export const SignInStepUpdate = z.strictObject({
  type: z.literal('SIGN_IN_STEP'),
  step: z.enum(['get-ready', 'sign-in-page', 'paste-code', 'check-plan']),
  url: z.url().optional(),
  progress: DownloadProgressSchema.optional(),
  wrongCode: z.literal(true).optional(),
  /** Main opens `url`, as the vendor program won't; the window never gets it. */
  openPage: z.literal(true).optional(),
})

export const SignInFailureSchema = z.strictObject({
  reason: z.enum([
    'download-failed',
    'no-space',
    'no-answer',
    'plan-refused',
    'failed',
  ]),
  message: z.string(),
})

export type SignInFailure = z.infer<typeof SignInFailureSchema>

const SignInConnected = z.strictObject({
  type: z.literal('SIGN_IN_FINISHED'),
  outcome: z.literal('connected'),
  account: AccountSchema,
})

const SignInCanceled = z.strictObject({
  type: z.literal('SIGN_IN_FINISHED'),
  outcome: z.literal('canceled'),
})

const SignInFailed = z.strictObject({
  type: z.literal('SIGN_IN_FINISHED'),
  outcome: z.literal('failed'),
  failure: SignInFailureSchema,
})

export const SignInFinishedUpdate = z.discriminatedUnion('outcome', [
  SignInConnected,
  SignInCanceled,
  SignInFailed,
])

export type SignInFinished = z.infer<typeof SignInFinishedUpdate>

export const SIGN_IN_CANCELED: SignInFinished = {
  type: 'SIGN_IN_FINISHED',
  outcome: 'canceled',
}

export function signInFailed(
  reason: SignInFailure['reason'],
  message: string
): SignInFinished {
  return {
    type: 'SIGN_IN_FINISHED',
    outcome: 'failed',
    failure: {reason, message},
  }
}

export const SignInUpdateSchema = z.discriminatedUnion('type', [
  SignInStepUpdate,
  SignInFinishedUpdate,
])

export type SignInUpdate = z.infer<typeof SignInUpdateSchema>

export const SignInStepEvent = SignInStepUpdate.extend({
  provider: ProviderIdSchema,
})

export type SignInStep = z.infer<typeof SignInStepEvent>

export const SignInFinishedEvent = z.discriminatedUnion('outcome', [
  SignInConnected.extend({provider: ProviderIdSchema}),
  SignInCanceled.extend({provider: ProviderIdSchema}),
  SignInFailed.extend({provider: ProviderIdSchema}),
])

export const ProviderEventSchema = z.discriminatedUnion('type', [
  ProviderStatusEvent,
  UsageUpdatedEvent,
  McpServerStatusEvent,
  ModelsChangedEvent,
  SignInStepEvent,
  SignInFinishedEvent,
])

export type ProviderEvent = z.infer<typeof ProviderEventSchema>
