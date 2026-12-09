import type {Database} from '#modules/database/main'
import type {Tree} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {McpServerIdSchema} from '@uz/contract/mcp-servers'
import {ApprovalGrantSchema} from '@uz/contract/permissions'
import {TREE_TITLE_MAX_LENGTH} from '@uz/contract/trees'
import {eq, getColumns, sql} from 'drizzle-orm'
import {z} from 'zod'

import {
  FolderSkillsSchema,
  OwnSkillsSchema,
  PluginSkillsSchema,
  WholePluginIdsSchema,
  folderSkills,
  ownSkills,
  pluginSkills,
  wholePluginIds,
} from './skill-switches'

const {
  trees,
  prompts,
  systemPrompts,
  workingCopies,
  mcpServers,
  treeMcpServers,
} = schema

export const GrantsSchema = z.array(ApprovalGrantSchema)

const McpServerIdsSchema = z.array(McpServerIdSchema)

const mcpServerIds = sql<string>`(
  select json_group_array(id) from (
    select ${mcpServers.serverId} as id from ${treeMcpServers}
    join ${mcpServers} on ${mcpServers.serverId} = ${treeMcpServers.serverId}
    where ${treeMcpServers.treeId} = ${trees.id}
    order by ${mcpServers.createdAt}, ${mcpServers}.rowid
  )
)`

const rootText = sql<string | null>`(
  select ${prompts.text} from ${prompts}
  where ${prompts.treeId} = ${trees.id} and ${prompts.parentReplyId} is null
  order by ${prompts.createdAt}, ${prompts.id}
  limit 1
)`

export const lastActiveAt = sql`coalesce(
  (select max(${prompts.createdAt}) from ${prompts}
    where ${prompts.treeId} = ${trees.id}),
  ${trees.createdAt}
)`

const folderReplyId = sql<string | null>`(
  select ${workingCopies.headReplyId} from ${workingCopies}
  where ${workingCopies.treeId} = ${trees.id} and ${workingCopies.linked}
)`

const rowFields = {
  ...getColumns(trees),
  rootText,
  folderReplyId,
  mcpServerIds,
  folderSkills,
  pluginSkills,
  wholePluginIds,
  ownSkills,
  systemPromptText: systemPrompts.text,
  lastActiveAt: lastActiveAt.mapWith(trees.createdAt),
}

function firstLineOf(text: string | null) {
  const line = text?.split('\n', 1)[0]?.trim()

  return line ? line.slice(0, TREE_TITLE_MAX_LENGTH) : null
}

type TreeRow = NonNullable<ReturnType<ReturnType<typeof selectRows>['get']>>

export function selectRows(db: Database) {
  return db
    .select(rowFields)
    .from(trees)
    .innerJoin(systemPrompts, eq(systemPrompts.id, trees.systemPromptId))
}

export function toTree(row: TreeRow): Tree {
  return {
    id: row.id,
    title: row.title,
    collectionId: row.collectionId,
    firstLine: firstLineOf(row.rootText),
    createdAt: row.createdAt.toISOString(),
    lastActiveAt: row.lastActiveAt.toISOString(),
    unseenFailure: row.unseenFailure,
    systemPrompt: {id: row.systemPromptId, text: row.systemPromptText},
    tools: {
      webSearch: row.webSearch,
      subagents: row.subagents,
      claudeConnectors: row.claudeConnectors,
      claudeBuiltInSkills: row.claudeBuiltInSkills,
      chatgptBuiltInSkills: row.chatgptBuiltInSkills,
      chatgptRemotePlugins: row.chatgptRemotePlugins,
    },
    mcpServerIds: McpServerIdsSchema.parse(JSON.parse(row.mcpServerIds)),
    folderSkills: FolderSkillsSchema.parse(JSON.parse(row.folderSkills)),
    pluginSkills: PluginSkillsSchema.parse(JSON.parse(row.pluginSkills)),
    wholePluginIds: WholePluginIdsSchema.parse(JSON.parse(row.wholePluginIds)),
    ownSkills: OwnSkillsSchema.parse(JSON.parse(row.ownSkills)),
    setupCommand: row.setupCommand,
    permissionMode: row.permissionMode,
    grants: GrantsSchema.parse(row.approvalGrants),
    linkedFolder:
      row.linkedFolder === null
        ? null
        : {
            path: row.linkedFolder,
            replyId: row.folderReplyId,
            sync: row.syncFolder,
            syncFailure: row.folderSyncFailure,
          },
  }
}
