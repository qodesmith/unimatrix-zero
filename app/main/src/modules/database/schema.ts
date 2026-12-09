import type {AnySQLiteColumn} from 'drizzle-orm/sqlite-core'

import {integer, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core'

import {createdAt, id} from './columns'

export {layout, providers, settings, themes} from './app-schema'

export * from './sessions-schema'

const PERMISSION_MODES = [
  'full-access',
  'auto',
  'auto-accept-edits',
  'supervised',
] as const

function permissionMode() {
  return text('permission_mode', {enum: PERMISSION_MODES})
}

function toolSwitch(name: string, existing: boolean) {
  return integer(name, {mode: 'boolean'}).notNull().default(existing)
}

/** Append-only: a Tree and each Reply point at the text they run under. */
export const systemPrompts = sqliteTable(
  'system_prompts',
  {
    id: id(),
    hash: text('hash').notNull(),
    text: text('text').notNull(),
    createdAt: createdAt(),
  },
  table => [uniqueIndex('system_prompts_hash').on(table.hash)]
)

export const collections = sqliteTable('collections', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
})

export const trees = sqliteTable('trees', {
  id: id(),
  title: text('title'),
  /** Null while the Tree sits at the top level. */
  collectionId: text('collection_id').references(() => collections.id, {
    onDelete: 'set null',
  }),
  unseenFailure: integer('unseen_failure', {mode: 'boolean'})
    .notNull()
    .default(false),
  systemPromptId: text('system_prompt_id')
    .notNull()
    .references(() => systemPrompts.id),
  webSearch: toolSwitch('web_search', true),
  subagents: toolSwitch('subagents', true),
  claudeConnectors: toolSwitch('claude_connectors', false),
  claudeBuiltInSkills: toolSwitch('claude_built_in_skills', false),
  chatgptBuiltInSkills: toolSwitch('chatgpt_built_in_skills', false),
  chatgptRemotePlugins: toolSwitch('chatgpt_remote_plugins', false),
  approvalGrants: text('approval_grants', {mode: 'json'}).notNull().default([]),
  setupCommand: text('setup_command'),
  /** The Tree's own Permission mode; null while it uses the global one. */
  permissionMode: permissionMode(),
  /** Absolute path. */
  linkedFolder: text('linked_folder'),
  syncFolder: integer('sync_folder', {mode: 'boolean'})
    .notNull()
    .default(false),
  /** Why sync last failed to put the Thread ending at `replyId` in the folder. */
  folderSyncFailure: text('folder_sync_failure', {mode: 'json'}).$type<{
    replyId: string
    message: string
  }>(),
  createdAt: createdAt(),
})

export const systemPromptLibrary = sqliteTable('system_prompt_library', {
  id: id(),
  name: text('name').notNull(),
  text: text('text').notNull(),
  createdAt: createdAt(),
})

export const prompts = sqliteTable('prompts', {
  id: id(),
  treeId: text('tree_id')
    .notNull()
    .references(() => trees.id, {onDelete: 'cascade'}),
  parentReplyId: text('parent_reply_id').references(
    (): AnySQLiteColumn => replies.id,
    {onDelete: 'cascade'}
  ),
  text: text('text').notNull(),
  userEdit: text('user_edit', {mode: 'json'})
    .notNull()
    .default([])
    .$type<unknown[]>(),
  createdAt: createdAt(),
})

export const attachments = sqliteTable('attachments', {
  id: id(),
  sha256: text('sha256'),
  name: text('name').notNull(),
  mediaType: text('media_type', {
    enum: [
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'application/pdf',
      'text/plain',
      'application/octet-stream',
      'inode/directory',
    ],
  }).notNull(),
  size: integer('size').notNull(),
  shrunkSha256: text('shrunk_sha256'),
  shrunkMediaType: text('shrunk_media_type', {
    enum: ['image/png', 'image/jpeg'],
  }),
  shrunkSize: integer('shrunk_size'),
  folderPath: text('folder_path'),
  extraction: text('extraction', {mode: 'json'}),
  createdAt: createdAt(),
})

export const promptAttachments = sqliteTable(
  'prompt_attachments',
  {
    id: id(),
    promptId: text('prompt_id')
      .notNull()
      .references(() => prompts.id, {onDelete: 'cascade'}),
    attachmentId: text('attachment_id')
      .notNull()
      .references(() => attachments.id),
    position: integer('position').notNull(),
  },
  table => [
    uniqueIndex('prompt_attachments_position').on(
      table.promptId,
      table.position
    ),
  ]
)

export const replies = sqliteTable(
  'replies',
  {
    id: id(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    promptId: text('prompt_id')
      .notNull()
      .references(() => prompts.id, {onDelete: 'cascade'}),
    provider: text('provider', {enum: ['claude', 'chatgpt']}).notNull(),
    model: text('model').notNull(),
    status: text('status', {
      enum: ['streaming', 'complete', 'stopped', 'failed', 'interrupted'],
    }).notNull(),
    content: text('content', {mode: 'json'}).notNull().$type<unknown[]>(),
    /** Each Subagent's row; its steps are never stored. */
    subagents: text('subagents', {mode: 'json'})
      .notNull()
      .default([])
      .$type<unknown[]>(),
    failure: text('failure', {mode: 'json'}),
    systemPromptId: text('system_prompt_id')
      .notNull()
      .references(() => systemPrompts.id),
    sessionId: text('session_id'),
    sessionMessageId: text('session_message_id'),
    sessionPromptId: text('session_prompt_id'),
    /**
     * The first Prompt of deleted Turns still in the session; the next send
     * cuts there unless its Provider cut first.
     */
    sessionDropFrom: text('session_drop_from'),
    contextSize: integer('context_size'),
    contextWindow: integer('context_window'),
    rebuilt: integer('rebuilt', {mode: 'boolean'}).notNull().default(false),
    snapshotCommit: text('snapshot_commit'),
    noSnapshot: text('no_snapshot', {enum: ['no-files', 'failed']}),
    /** Kept after its Working copy is deleted. */
    workingCopyId: text('working_copy_id'),
    /**
     * The Snapshot its changed files count from when it isn't the one above
     * it: the Linked folder's as it was linked.
     */
    filesFrom: text('files_from'),
    /** The effective mode it ran under; null for a Reply from before. */
    permissionMode: permissionMode(),
    createdAt: createdAt(),
  },
  table => [uniqueIndex('replies_prompt_id').on(table.promptId)]
)

/**
 * One Thread's folder. It holds the files of `headReplyId`, the last Reply
 * that ran in it, and goes when that Reply is deleted.
 */
export const workingCopies = sqliteTable('working_copies', {
  id: id(),
  treeId: text('tree_id')
    .notNull()
    .references(() => trees.id, {onDelete: 'cascade'}),
  /** Relative to `userData`, `/`-separated; absolute for the Linked folder. */
  folder: text('folder').notNull(),
  /** The Tree's Linked folder, which the app never removes or fills. */
  linked: integer('linked', {mode: 'boolean'}).notNull().default(false),
  /**
   * The Linked folder as linked, until a Reply runs there. A Thread leaving it
   * with no Snapshot to count hand edits from keeps it here, and its next
   * Reply starts from it.
   */
  linkSnapshot: text('link_snapshot'),
  /**
   * The Linked folder as its Thread left it, hand edits included: the folder
   * is filled from it, and the next Prompt's User edit counts to it.
   */
  handEdits: text('hand_edits'),
  headReplyId: text('head_reply_id'),
  /**
   * Ignored files the folder it was made from had and it didn't get, taken
   * after the Tree's Setup command ran there.
   */
  missingFiles: text('missing_files', {mode: 'json'})
    .notNull()
    .default([])
    .$type<string[]>(),
  /** Left-out files may not have come, and which is unknown. */
  missingUnknown: integer('missing_unknown', {mode: 'boolean'})
    .notNull()
    .default(false),
  /** Filled from a Snapshot older than the one of the Reply it branched from. */
  olderSnapshot: integer('older_snapshot', {mode: 'boolean'})
    .notNull()
    .default(false),
  setupFailure: text('setup_failure'),
  /** False until its files are in, so its next Reply fills it again. */
  filled: integer('filled', {mode: 'boolean'}).notNull().default(true),
  createdAt: createdAt(),
})

/** Keyed to the session, which keeps the Compaction after its Reply goes. */
export const compactions = sqliteTable('compactions', {
  id: id(),
  provider: text('provider', {enum: ['claude', 'chatgpt']}).notNull(),
  sessionId: text('session_id').notNull(),
  boundaryId: text('boundary_id'),
  replyId: text('reply_id').references(() => replies.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
})
