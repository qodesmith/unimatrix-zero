import {CrashSchema} from '#modules/diagnostics/main'
import {LayoutSchema} from '#modules/layout/main'
import {
  McpMissingProgramSchema,
  McpServerLibrarySchema,
} from '#modules/mcp-servers/main'
import {PermissionModeSchema} from '#modules/permissions/main'
import {
  McpServerStatusEvent,
  ModelChoiceSchema,
  ModelSchema,
  ProviderEventSchema,
  ProviderIdSchema,
  ProviderStatusSchema,
  SandboxOffReasonSchema,
  SignInStepEvent,
  UsageSchema,
} from '#modules/providers/main'
import {SettingsSchema} from '#modules/settings/main'
import {BytesSchema} from '#modules/sizes/main'
import {
  NewPluginPartSchema,
  SkillClashSchema,
  SkillLibrarySchema,
} from '#modules/skills/main'
import {DiskSpaceSchema} from '#modules/storage/main'
import {SUMMARY_EVENTS} from '#modules/summaries/main'
import {SystemPromptLibrarySchema} from '#modules/system-prompts/main'
import {ThemeListSchema} from '#modules/theme/main'
import {CollectionSchema, TreeSchema} from '#modules/trees/main'
import {
  AdminAskRequestedEvent,
  ApprovalRequestedEvent,
  FilesChangedEvent,
  FilesNotSavedEvent,
  FolderChangedEvent,
  ReplyEventSchema,
  StreamingReplySchema,
  UserEditedEvent,
} from '#modules/turns/main'
import {z} from 'zod'

export const SnapshotEvent = z.strictObject({
  type: z.literal('SNAPSHOT'),
  app: z.strictObject({version: z.string()}),
  replies: z.array(StreamingReplySchema),
  approvals: z.array(ApprovalRequestedEvent),
  adminAsks: z.array(AdminAskRequestedEvent),
  providers: z.array(ProviderStatusSchema),
  models: z.record(ProviderIdSchema, z.array(ModelSchema)),
  /** Null for a Provider never read since it connected. */
  usage: z.record(ProviderIdSchema, UsageSchema.nullable()),
  lastModel: ModelChoiceSchema.nullable(),
  signIn: SignInStepEvent.nullable(),
  settings: SettingsSchema,
  systemPrompts: SystemPromptLibrarySchema,
  themes: ThemeListSchema,
  mcpServers: McpServerLibrarySchema,
  mcpServerStatus: z.array(McpServerStatusEvent),
  missingPrograms: z.array(McpMissingProgramSchema),
  skills: SkillLibrarySchema,
  layout: LayoutSchema,
  disk: DiskSpaceSchema,
  crash: CrashSchema.nullable(),
})

/** A crash for the Band to show, or null once it's dismissed. */
export const CrashChangedEvent = z.strictObject({
  type: z.literal('CRASH_CHANGED'),
  crash: CrashSchema.nullable(),
})

export const DiskSpaceChangedEvent = z.strictObject({
  type: z.literal('DISK_SPACE_CHANGED'),
  disk: DiskSpaceSchema,
})

export const SettingsChangedEvent = z.strictObject({
  type: z.literal('SETTINGS_CHANGED'),
  settings: SettingsSchema,
})

export const ThemesChangedEvent = z.strictObject({
  type: z.literal('THEMES_CHANGED'),
  themes: ThemeListSchema,
})

export const SystemPromptsChangedEvent = z.strictObject({
  type: z.literal('SYSTEM_PROMPTS_CHANGED'),
  systemPrompts: SystemPromptLibrarySchema,
})

export const McpServersChangedEvent = z.strictObject({
  type: z.literal('MCP_SERVERS_CHANGED'),
  mcpServers: McpServerLibrarySchema,
  /**
   * Every status main still holds, which a window takes in place of its own:
   * main drops a server's status when its settings change or it is deleted.
   */
  mcpServerStatus: z.array(McpServerStatusEvent),
  /** Checked again at each change, against the `PATH` read at launch. */
  missingPrograms: z.array(McpMissingProgramSchema),
})

export const SkillsChangedEvent = z.strictObject({
  type: z.literal('SKILLS_CHANGED'),
  skills: SkillLibrarySchema,
  /**
   * Skills a rescan switched off, or left off, as a manifest's change or a
   * Plugin's new Skill gave them a name on.
   */
  clashes: z.array(SkillClashSchema),
  newParts: z.array(NewPluginPartSchema),
})

export const LayoutChangedEvent = z.strictObject({
  type: z.literal('LAYOUT_CHANGED'),
  layout: LayoutSchema,
})

export const LastModelChangedEvent = z.strictObject({
  type: z.literal('LAST_MODEL_CHANGED'),
  model: ModelChoiceSchema,
})

export const TreeCreatedEvent = z.strictObject({
  type: z.literal('TREE_CREATED'),
  tree: TreeSchema,
})

export const TreeChangedEvent = z.strictObject({
  type: z.literal('TREE_CHANGED'),
  tree: TreeSchema,
})

export const TreeDeletedEvent = z.strictObject({
  type: z.literal('TREE_DELETED'),
  treeId: z.uuid(),
})

/** The system opened the app with an Archive, such as by a double-click. */
export const ArchiveOpenedEvent = z.strictObject({
  type: z.literal('ARCHIVE_OPENED'),
  fileId: z.uuid(),
})

export const CollectionsChangedEvent = z.strictObject({
  type: z.literal('COLLECTIONS_CHANGED'),
  collections: z.array(CollectionSchema),
})

export const SnapshotsWaitingEvent = z.strictObject({
  type: z.literal('SNAPSHOTS_WAITING'),
})

export const SnapshotsDownloadFailedEvent = z.strictObject({
  type: z.literal('SNAPSHOTS_DOWNLOAD_FAILED'),
  noSpace: z.strictObject({bytes: BytesSchema, free: BytesSchema}).optional(),
})

export const SnapshotsDownloadedEvent = z.strictObject({
  type: z.literal('SNAPSHOTS_DOWNLOADED'),
})

export const SnapshotsNeedNewerLinuxEvent = z.strictObject({
  type: z.literal('SNAPSHOTS_NEED_NEWER_LINUX'),
})

/** A Reply's own probe found its Provider's Sandbox off (ADR 0018). */
export const SandboxOffAtReplyEvent = z.strictObject({
  type: z.literal('SANDBOX_OFF_AT_REPLY'),
  provider: ProviderIdSchema,
  reason: SandboxOffReasonSchema,
  permissionMode: PermissionModeSchema,
})

export const EventSchema = z.discriminatedUnion('type', [
  SnapshotEvent,
  TreeCreatedEvent,
  TreeChangedEvent,
  TreeDeletedEvent,
  CollectionsChangedEvent,
  ArchiveOpenedEvent,
  SettingsChangedEvent,
  DiskSpaceChangedEvent,
  CrashChangedEvent,
  SystemPromptsChangedEvent,
  ThemesChangedEvent,
  McpServersChangedEvent,
  SkillsChangedEvent,
  LayoutChangedEvent,
  LastModelChangedEvent,
  ReplyEventSchema,
  FilesChangedEvent,
  FilesNotSavedEvent,
  UserEditedEvent,
  FolderChangedEvent,
  SnapshotsWaitingEvent,
  SnapshotsDownloadFailedEvent,
  SnapshotsDownloadedEvent,
  SnapshotsNeedNewerLinuxEvent,
  SandboxOffAtReplyEvent,
  ...SUMMARY_EVENTS,
  ProviderEventSchema,
])

export type AppEvent = z.infer<typeof EventSchema>
