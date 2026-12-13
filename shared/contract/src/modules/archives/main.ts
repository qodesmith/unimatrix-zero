import type {Settings} from '#modules/settings/main'

import {ProviderIdSchema} from '#modules/providers/main'
import {SystemPromptEntrySchema} from '#modules/system-prompts/main'
import {ThemeEntrySchema} from '#modules/theme/main'
import {z} from 'zod'

/**
 * An Archive is a zip of the JSON documents below plus the files they name
 * (ADR 0011). Its paths, by the functions in `ARCHIVE_PATHS`:
 *
 * - `manifest.json`: the manifest, written last.
 * - `trees/<treeId>/tree.json`: one document per Tree.
 * - `trees/<treeId>/store.bundle`: the Tree's hidden store as a git bundle of the
 *   app's own refs, absent while it has no Snapshot.
 * - `trees/<treeId>/large-files/<sha256>`: its large-file folder.
 * - `attachments/<sha256>`: each attachment once, whatever its names.
 * - `attachments/shrunk/<sha256>.<png|jpg>`: each shrunk copy.
 * - `sessions/<provider>/<sessionId>.jsonl`: a Provider session's data, one
 *   `ArchivedSessionLine` per line.
 * - `settings.json`, `system-prompt-library.json`, `themes.json`: only in an
 *   Archive of everything.
 */
export const ARCHIVE_FORMAT_ID = 'unimatrix-zero-archive'

export const ARCHIVE_FORMAT_VERSION = 1

export const ARCHIVE_EXTENSION = '.uzarchive'

const SHRUNK_EXTENSIONS = {'image/png': 'png', 'image/jpeg': 'jpg'} as const

export const ARCHIVE_PATHS = {
  manifest: 'manifest.json',
  tree: (treeId: string) => `trees/${treeId}/tree.json`,
  bundle: (treeId: string) => `trees/${treeId}/store.bundle`,
  largeFile: (treeId: string, sha256: string) =>
    `trees/${treeId}/large-files/${sha256}`,
  attachment: (sha256: string) => `attachments/${sha256}`,
  shrunk: (sha256: string, mediaType: keyof typeof SHRUNK_EXTENSIONS) =>
    `attachments/shrunk/${sha256}.${SHRUNK_EXTENSIONS[mediaType]}`,
  session: (provider: z.infer<typeof ProviderIdSchema>, sessionId: string) =>
    `sessions/${provider}/${sessionId}.jsonl`,
  settings: 'settings.json',
  systemPromptLibrary: 'system-prompt-library.json',
  themes: 'themes.json',
}

const Bytes = z.number().int().nonnegative()

const Sha256 = z.string().regex(/^[\da-f]{64}$/u)

const Timestamp = z.iso.datetime()

const PermissionModeRun = z
  .enum(['full-access', 'auto', 'auto-accept-edits', 'supervised'])
  .nullable()

const ArchivedAttachmentSchema = z.strictObject({
  id: z.uuid(),
  /** Null for an attached folder, which is kept by its path alone. */
  sha256: Sha256.nullable(),
  name: z.string(),
  mediaType: z.string(),
  size: Bytes,
  shrunk: z
    .strictObject({
      sha256: Sha256,
      mediaType: z.enum(['image/png', 'image/jpeg']),
      size: Bytes,
    })
    .nullable(),
  folderPath: z.string().nullable(),
  createdAt: Timestamp,
})

const ArchivedPromptSchema = z.strictObject({
  id: z.uuid(),
  parentReplyId: z.uuid().nullable(),
  text: z.string(),
  userEdit: z.array(z.unknown()),
  /** Attachment ids, in the order the Prompt shows them. */
  attachmentIds: z.array(z.uuid()),
  createdAt: Timestamp,
})

/** As the app stores it: `content`, `subagents` and `failure` are its own. */
const ArchivedReplySchema = z.strictObject({
  id: z.uuid(),
  promptId: z.uuid(),
  provider: ProviderIdSchema,
  model: z.string(),
  status: z.enum(['streaming', 'complete', 'stopped', 'failed', 'interrupted']),
  content: z.array(z.unknown()),
  subagents: z.array(z.unknown()),
  failure: z.unknown(),
  systemPromptId: z.uuid(),
  sessionId: z.string().nullable(),
  sessionMessageId: z.string().nullable(),
  sessionPromptId: z.string().nullable(),
  sessionDropFrom: z.string().nullable(),
  contextSize: z.int().nullable(),
  contextWindow: z.int().nullable(),
  rebuilt: z.boolean(),
  snapshotCommit: z.string().nullable(),
  noSnapshot: z.enum(['no-files', 'failed']).nullable(),
  workingCopyId: z.string().nullable(),
  filesFrom: z.string().nullable(),
  permissionMode: PermissionModeRun,
  createdAt: Timestamp,
})

const ArchivedWorkingCopySchema = z.strictObject({
  id: z.uuid(),
  /** Relative to the app's data folder, or absolute for the Linked folder. */
  folder: z.string(),
  linked: z.boolean(),
  linkSnapshot: z.string().nullable(),
  handEdits: z.string().nullable(),
  headReplyId: z.string().nullable(),
  missingFiles: z.array(z.string()),
  missingUnknown: z.boolean(),
  olderSnapshot: z.boolean(),
  setupFailure: z.string().nullable(),
  filled: z.boolean(),
  createdAt: Timestamp,
})

const ArchivedCompactionSchema = z.strictObject({
  id: z.uuid(),
  provider: ProviderIdSchema,
  sessionId: z.string(),
  boundaryId: z.string().nullable(),
  replyId: z.uuid().nullable(),
  createdAt: Timestamp,
})

const ArchivedSessionSchema = z.strictObject({
  provider: ProviderIdSchema,
  sessionId: z.string(),
})

/**
 * A Tree's own Permission mode and its grants are #270's. The Tree's Skill,
 * Plugin and MCP server switches name this computer's library, so they stay.
 */
export const ArchivedTreeSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().nullable(),
  createdAt: Timestamp,
  collection: z.strictObject({id: z.uuid(), name: z.string()}).nullable(),
  systemPromptId: z.uuid(),
  tools: z.strictObject({
    webSearch: z.boolean(),
    subagents: z.boolean(),
    claudeConnectors: z.boolean(),
    claudeBuiltInSkills: z.boolean(),
    chatgptBuiltInSkills: z.boolean(),
    chatgptRemotePlugins: z.boolean(),
  }),
  setupCommand: z.string().nullable(),
  linkedFolder: z
    .strictObject({path: z.string(), sync: z.boolean()})
    .nullable(),
  /** Every System prompt text the Tree and its Replies point at, by id. */
  systemPrompts: z.array(z.strictObject({id: z.uuid(), text: z.string()})),
  prompts: z.array(ArchivedPromptSchema),
  replies: z.array(ArchivedReplySchema),
  attachments: z.array(ArchivedAttachmentSchema),
  workingCopies: z.array(ArchivedWorkingCopySchema),
  compactions: z.array(ArchivedCompactionSchema),
  sessions: z.array(ArchivedSessionSchema),
})

export type ArchivedTree = z.infer<typeof ArchivedTreeSchema>

/** Each session's bytes are base64, never parsed (ADR 0004). */
export const ArchivedSessionLineSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('entry'),
    projectKey: z.string(),
    subpath: z.string(),
    position: z.int(),
    uuid: z.string().nullable(),
    data: z.base64(),
  }),
  z.strictObject({
    kind: z.literal('file'),
    projectKey: z.string(),
    path: z.string(),
    data: z.base64(),
  }),
])

export type ArchivedSessionLine = z.infer<typeof ArchivedSessionLineSchema>

/** Parsing drops the fields that only this computer's list has. */
export const ArchivedSystemPromptLibrarySchema = z.array(
  SystemPromptEntrySchema.omit({preset: true}).strip()
)

export const ArchivedThemesSchema = z.array(
  ThemeEntrySchema.omit({builtIn: true}).strip()
)

/** Every JSON document an Archive holds but the manifest. */
export type ArchiveDocument =
  | ArchivedTree
  | Settings
  | z.infer<typeof ArchivedSystemPromptLibrarySchema>
  | z.infer<typeof ArchivedThemesSchema>

const ArchiveKindSchema = z.enum(['tree', 'everything'])

/** Every entry but the manifest, hashed as it was written. */
const ArchivedFileSchema = z.strictObject({
  path: z.string(),
  size: Bytes,
  sha256: Sha256,
})

export const ArchiveManifestSchema = z.strictObject({
  id: z.literal(ARCHIVE_FORMAT_ID),
  version: z.int().positive(),
  kind: ArchiveKindSchema,
  createdAt: Timestamp,
  trees: z.array(z.strictObject({id: z.uuid(), title: z.string().nullable()})),
  files: z.array(ArchivedFileSchema),
})

export type ArchiveManifest = z.infer<typeof ArchiveManifestSchema>

export const ArchiveTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('tree'), treeId: z.uuid()}),
  z.strictObject({kind: z.literal('everything')}),
])

export type ArchiveTarget = z.infer<typeof ArchiveTargetSchema>

/** The order the Archive dialog lists them in. */
export const ARCHIVE_PARTS = [
  'turns',
  'attachments',
  'treeFiles',
  'providerSessions',
  'appData',
] as const

export type ArchivePart = (typeof ARCHIVE_PARTS)[number]

/** `appData` (Settings, the library and Themes) is null for one Tree. */
export const ArchiveContentsSchema = z.strictObject({
  name: z.string().min(1),
  trees: z.int().nonnegative(),
  parts: z.strictObject({
    turns: Bytes,
    attachments: Bytes,
    treeFiles: Bytes,
    providerSessions: Bytes,
    appData: Bytes.nullable(),
  }) satisfies z.ZodType<Record<ArchivePart, number | null>>,
  total: Bytes,
  /** On the disk that holds the app's data. */
  free: Bytes,
})

export type ArchiveContents = z.infer<typeof ArchiveContentsSchema>

const GIB = 1024 * 1024 * 1024

/** The fit check: the Archive plus 1 GB to spare (PRD §15). */
export function archiveFits(bytes: number, free: number) {
  return bytes + GIB <= free
}

export function spaceNeededFor(bytes: number) {
  return bytes + GIB
}
