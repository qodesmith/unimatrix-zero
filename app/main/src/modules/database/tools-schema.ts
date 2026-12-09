import {integer, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core'

import {createdAt, id} from './columns'
import {trees} from './schema'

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
