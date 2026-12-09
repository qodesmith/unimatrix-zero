import type {AnySQLiteColumn} from 'drizzle-orm/sqlite-core'

import {sql} from 'drizzle-orm'
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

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

function onInNewTrees() {
  return integer('on_in_new_trees', {mode: 'boolean'}).notNull().default(true)
}

/** Read afresh at each scan: the app keeps no Skill of its own. */
export const skillFolders = sqliteTable(
  'skill_folders',
  {
    id: id(),
    /** Absolute path. */
    folder: text('folder').notNull(),
    onInNewTrees: onInNewTrees(),
    createdAt: createdAt(),
  },
  table => [uniqueIndex('skill_folders_folder').on(table.folder)]
)

export const plugins = sqliteTable(
  'plugins',
  {
    id: id(),
    /** Absolute path. */
    folder: text('folder').notNull(),
    /** Its manifest's, else its folder's: both kept up to date by a rescan. */
    name: text('name').notNull(),
    /** The last scan's, so the next can tell a Skill that is new. */
    skillNames: text('skill_names', {mode: 'json'})
      .notNull()
      .$type<string[]>()
      .default([]),
    /** The last scan's Skill namespaces, so the next can tell one renamed. */
    skillNamespaces: text('skill_namespaces', {mode: 'json'})
      .notNull()
      .$type<Record<string, string | null>>()
      .default({}),
    onInNewTrees: onInNewTrees(),
    createdAt: createdAt(),
  },
  table => [uniqueIndex('plugins_folder').on(table.folder)]
)

/** Values such as tokens are stored as the user gave them, in plain text. */
export const mcpServers = sqliteTable(
  'mcp_servers',
  {
    id: id(),
    serverId: text('server_id').notNull(),
    /** A Plugin's server is named by its key in the Plugin's MCP config. */
    name: text('name').notNull(),
    transport: text('transport', {mode: 'json'}).notNull().$type<unknown>(),
    onInNewTrees: onInNewTrees(),
    /** Null for the library's own entries. */
    pluginId: text('plugin_id').references(() => plugins.id, {
      onDelete: 'cascade',
    }),
    /** A Plugin's server as the user last accepted it. */
    acceptedTransport: text('accepted_transport', {
      mode: 'json',
    }).$type<unknown>(),
    createdAt: createdAt(),
  },
  table => [
    uniqueIndex('mcp_servers_server_id').on(table.serverId),
    uniqueIndex('mcp_servers_plugin_name').on(table.pluginId, table.name),
  ]
)

export const treeMcpServers = sqliteTable(
  'tree_mcp_servers',
  {
    id: id(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    serverId: text('server_id')
      .notNull()
      .references(() => mcpServers.serverId, {onDelete: 'cascade'}),
  },
  table => [
    uniqueIndex('tree_mcp_servers_tree_server').on(
      table.treeId,
      table.serverId
    ),
  ]
)

/**
 * A library Skill is on in a Tree while a row holds its folder and name, so one
 * that leaves its folder and comes back is still on.
 */
export const treeSkills = sqliteTable(
  'tree_skills',
  {
    id: id(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    skillFolderId: text('skill_folder_id')
      .notNull()
      .references(() => skillFolders.id, {onDelete: 'cascade'}),
    name: text('name').notNull(),
  },
  table => [
    uniqueIndex('tree_skills_tree_folder_name').on(
      table.treeId,
      table.skillFolderId,
      table.name
    ),
  ]
)

/**
 * A Skill in a Working copy's own `.agents/skills` or `.claude/skills`, from
 * the first scan that found it: its switch, and its name as last found, so two
 * on in the Tree that no one Working copy holds both of still clash.
 */
export const treeOwnSkills = sqliteTable(
  'tree_own_skills',
  {
    id: id(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    path: text('path').notNull(),
    name: text('name').notNull(),
    namespace: text('namespace'),
    on: integer('on', {mode: 'boolean'}).notNull(),
    createdAt: createdAt(),
  },
  table => [
    uniqueIndex('tree_own_skills_tree_path').on(table.treeId, table.path),
  ]
)

export const treePluginSkills = sqliteTable(
  'tree_plugin_skills',
  {
    id: id(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    pluginId: text('plugin_id')
      .notNull()
      .references(() => plugins.id, {onDelete: 'cascade'}),
    name: text('name').notNull(),
  },
  table => [
    uniqueIndex('tree_plugin_skills_tree_plugin_name').on(
      table.treeId,
      table.pluginId,
      table.name
    ),
  ]
)

/** Switched on as a whole in the Tree: what the Plugin adds later comes on. */
export const treePlugins = sqliteTable(
  'tree_plugins',
  {
    id: id(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    pluginId: text('plugin_id')
      .notNull()
      .references(() => plugins.id, {onDelete: 'cascade'}),
  },
  table => [
    uniqueIndex('tree_plugins_tree_plugin').on(table.treeId, table.pluginId),
  ]
)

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

/**
 * What search reads: a Tree's title, a Prompt with its attachments' names, or
 * a finished Reply's visible text. The `search_fts` index follows it through
 * triggers (`search-index.ts`). `rowid` is that index's key and never leaves
 * the database, so it is an integer where every other id is a UUIDv7.
 */
export const searchDocs = sqliteTable(
  'search_docs',
  {
    rowid: integer('rowid').primaryKey(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id, {onDelete: 'cascade'}),
    kind: text('kind', {enum: ['title', 'prompt', 'reply']}).notNull(),
    promptId: text('prompt_id').references(() => prompts.id, {
      onDelete: 'cascade',
    }),
    replyId: text('reply_id').references(() => replies.id, {
      onDelete: 'cascade',
    }),
    body: text('body').notNull(),
    names: text('names').notNull().default(''),
  },
  table => [
    index('search_docs_tree_id').on(table.treeId),
    uniqueIndex('search_docs_prompt_id').on(table.promptId),
    uniqueIndex('search_docs_reply_id').on(table.replyId),
    uniqueIndex('search_docs_title')
      .on(table.treeId)
      .where(sql`${table.kind} = 'title'`),
  ]
)
