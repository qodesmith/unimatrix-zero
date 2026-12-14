import type {ProviderId} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'

import {ProviderIdSchema} from '@uz/contract/providers'
import {BytesSchema} from '@uz/contract/sizes'
import {SystemPromptEntrySchema} from '@uz/contract/system-prompts'
import {ThemeEntrySchema} from '@uz/contract/theme'
import {z} from 'zod'

export const ARCHIVE_FORMAT_ID = 'unimatrix-zero-archive'

export const ARCHIVE_FORMAT_VERSION = 3

/**
 * This, the Permission modes and the grants below are written out, not
 * imported from the contract: a new value in the app then fails the typecheck
 * in `document.ts` until the format decides how to hold it.
 */
const ArchivedReplyStatusSchema = z.enum([
  'streaming',
  'complete',
  'stopped',
  'failed',
  'interrupted',
])

const ArchivedPermissionModeSchema = z.enum([
  'full-access',
  'auto',
  'auto-accept-edits',
  'supervised',
])

const ArchivedGrantSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('edits-in-tree')}),
  z.strictObject({kind: z.literal('edit'), path: z.string().min(1)}),
  z.strictObject({
    kind: z.literal('command'),
    command: z.string(),
    outsideSandbox: z.literal(true).optional(),
  }),
  z.strictObject({kind: z.literal('host'), host: z.string().min(1)}),
  z.strictObject({
    kind: z.literal('mcp-tool'),
    server: z.string(),
    tool: z.string(),
  }),
  z.strictObject({kind: z.literal('tool'), name: z.string().min(1)}),
])

const ShrunkMediaTypeSchema = z.enum(['image/png', 'image/jpeg'])

const SHRUNK_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
} as const satisfies Record<z.infer<typeof ShrunkMediaTypeSchema>, string>

/**
 * The manifest is written last. `store.bundle` is absent while its Tree has no
 * Snapshot, and the app-data files are only in an Archive of everything
 * (ADR 0011).
 */
export const ARCHIVE_PATHS = {
  manifest: 'manifest.json',
  tree: (treeId: string) => `trees/${treeId}/tree.json`,
  bundle: (treeId: string) => `trees/${treeId}/store.bundle`,
  largeFile: (treeId: string, sha256: string) =>
    `trees/${treeId}/large-files/${sha256}`,
  attachment: (sha256: string) => `attachments/${sha256}`,
  shrunk: (sha256: string, mediaType: z.infer<typeof ShrunkMediaTypeSchema>) =>
    `attachments/shrunk/${sha256}.${SHRUNK_EXTENSIONS[mediaType]}`,
  session: (provider: ProviderId, sessionId: string) =>
    `sessions/${provider}/${sessionId}.jsonl`,
  settings: 'settings.json',
  systemPromptLibrary: 'system-prompt-library.json',
  themes: 'themes.json',
}

const SHA256 = /^[\da-f]{64}$/u

const Sha256 = z.string().regex(SHA256)

const Timestamp = z.iso.datetime()

const ArchivedAttachmentSchema = z.strictObject({
  id: z.uuid(),
  /** Null for an attached folder, which is kept by its path alone. */
  sha256: Sha256.nullable(),
  name: z.string(),
  mediaType: z.string(),
  size: BytesSchema,
  shrunk: z
    .strictObject({
      sha256: Sha256,
      mediaType: ShrunkMediaTypeSchema,
      size: BytesSchema,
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

/**
 * `content`, `subagents` and `failure` are the app's own JSON, copied as
 * stored.
 */
const ArchivedReplySchema = z.strictObject({
  id: z.uuid(),
  promptId: z.uuid(),
  provider: ProviderIdSchema,
  model: z.string(),
  status: ArchivedReplyStatusSchema,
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
  permissionMode: ArchivedPermissionModeSchema.nullable(),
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

export type ArchivedSession = z.infer<typeof ArchivedSessionSchema>

/**
 * The library Skill, Plugin and MCP server switches point at this computer's
 * library rows, so the Archive leaves them out.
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
  /**
   * Null while it follows the global mode. A version 2 Archive has neither
   * this nor the grants, so each of its Trees follows the global mode.
   */
  permissionMode: ArchivedPermissionModeSchema.nullable().default(null),
  /** Its "Always allow in this Tree" grants. */
  grants: z.array(ArchivedGrantSchema).default([]),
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
  ownSkills: z.array(
    z.strictObject({
      path: z.string(),
      name: z.string(),
      namespace: z.string().nullable(),
      on: z.boolean(),
    })
  ),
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

/** Every entry but the manifest, hashed as it was written. */
const ArchivedFileSchema = z.strictObject({
  path: z.string(),
  size: BytesSchema,
  sha256: Sha256,
})

export const ArchiveManifestSchema = z.strictObject({
  id: z.literal(ARCHIVE_FORMAT_ID),
  version: z.int().positive(),
  kind: z.enum(['tree', 'everything']),
  createdAt: Timestamp,
  /**
   * The app's data folder where the Archive was made, which Provider sessions
   * name in each attachment's path. Null for a version 1 Archive.
   */
  dataFolder: z.string().nullable(),
  trees: z.array(z.strictObject({id: z.uuid(), title: z.string().nullable()})),
  files: z.array(ArchivedFileSchema),
})

export type ArchiveManifest = z.infer<typeof ArchiveManifestSchema>
