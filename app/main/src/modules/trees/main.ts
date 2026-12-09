import type {Database} from '#modules/database/main'
import type {SkillRef} from './skill-switches'
import type {AppEvent} from '@uz/contract/events'
import type {ApprovalGrant, PermissionMode} from '@uz/contract/permissions'
import type {TreeTools} from '@uz/contract/tools'
import type {Tree} from '@uz/contract/trees'
import type {ReplyStatus} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {indexTitle} from '#modules/search/main'
import {saveSystemPrompt} from '#modules/system-prompts/main'
import {McpServerIdSchema} from '@uz/contract/mcp-servers'
import {ApprovalGrantSchema, sameGrant} from '@uz/contract/permissions'
import {TREE_TITLE_MAX_LENGTH} from '@uz/contract/trees'
import {
  and,
  desc,
  eq,
  getColumns,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm'
import {z} from 'zod'

import {createCollections} from './collections'
import {
  FolderSkillsSchema,
  NO_SKILLS,
  OwnSkillsSchema,
  PluginSkillsSchema,
  WholePluginIdsSchema,
  folderSkills,
  insertNewTreeSkills,
  ownSkills,
  pluginSkills,
  setPluginServers,
  setPluginWhole,
  switchPluginSkillsOff,
  switchSkillsOff,
  switchSkillsOn,
  wholePluginIds,
} from './skill-switches'

export type {NewTreeSkills, SkillRef} from './skill-switches'

export {
  insertOwnSkills,
  renameOwnSkills,
  switchSkillsOff,
  switchSkillsOn,
} from './skill-switches'

const {
  trees,
  prompts,
  systemPrompts,
  workingCopies,
  mcpServers,
  treeMcpServers,
} = schema

const GrantsSchema = z.array(ApprovalGrantSchema)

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

const lastActiveAt = sql`coalesce(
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

function selectRows(db: Database) {
  return db
    .select(rowFields)
    .from(trees)
    .innerJoin(systemPrompts, eq(systemPrompts.id, trees.systemPromptId))
}

function toTree(row: TreeRow): Tree {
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

export function treeGrants(db: Database, treeId: string): ApprovalGrant[] {
  const row = db
    .select({grants: trees.approvalGrants})
    .from(trees)
    .where(eq(trees.id, treeId))
    .get()

  if (!row) throw new Error('That Tree no longer exists.')

  return GrantsSchema.parse(row.grants)
}

export function saveGrants(
  db: Database,
  treeId: string,
  grants: ApprovalGrant[]
) {
  db.update(trees)
    .set({approvalGrants: grants})
    .where(eq(trees.id, treeId))
    .run()
}

export type Trees = ReturnType<typeof createTrees>

export function createTrees(db: Database) {
  function get(id: string): Tree | null {
    const row = selectRows(db).where(eq(trees.id, id)).get()

    return row ? toTree(row) : null
  }

  function updated(row: {id: string} | undefined) {
    return row ? get(row.id) : null
  }

  return {
    collections: createCollections(db),

    create(
      now: Date,
      systemPrompt: string,
      tools: TreeTools,
      skills = NO_SKILLS
    ): Tree {
      const systemPromptId = saveSystemPrompt(db, systemPrompt)

      const id = db.transaction(tx => {
        const row = tx
          .insert(trees)
          .values({
            systemPromptId,
            ...tools,
            createdAt: now,
          })
          .returning({id: trees.id})
          .get()

        const switchedOn = tx
          .select({serverId: mcpServers.serverId})
          .from(mcpServers)
          .where(eq(mcpServers.onInNewTrees, true))
          .all()

        if (switchedOn.length > 0) {
          tx.insert(treeMcpServers)
            .values(
              switchedOn.map(({serverId}) => ({treeId: row.id, serverId}))
            )
            .run()
        }

        insertNewTreeSkills(tx, row.id, skills)

        return row.id
      })

      const tree = get(id)

      if (!tree) throw new Error('That Tree was not saved.')

      return tree
    },

    list(): Tree[] {
      return selectRows(db)
        .orderBy(desc(lastActiveAt), desc(trees.id))
        .all()
        .map(toTree)
    },

    get,

    rename(id: string, title: string): Tree | null {
      return updated(
        db.transaction(tx => {
          const row = tx
            .update(trees)
            .set({title})
            .where(eq(trees.id, id))
            .returning({id: trees.id})
            .get()

          if (row) indexTitle(tx, id)

          return row
        })
      )
    },

    nameAutomatically(id: string, title: string): Tree | null {
      return updated(
        db.transaction(tx => {
          const row = tx
            .update(trees)
            .set({title})
            .where(and(eq(trees.id, id), isNull(trees.title)))
            .returning({id: trees.id})
            .get()

          if (row) indexTitle(tx, id)

          return row
        })
      )
    },

    setSystemPrompt(id: string, text: string): Tree | null {
      if (!get(id)) return null

      return updated(
        db
          .update(trees)
          .set({systemPromptId: saveSystemPrompt(db, text)})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    setSetupCommand(id: string, command: string): Tree | null {
      return updated(
        db
          .update(trees)
          .set({setupCommand: command === '' ? null : command})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    setPermissionMode(id: string, mode: PermissionMode | null): Tree | null {
      return updated(
        db
          .update(trees)
          .set({permissionMode: mode})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    /** The Trees it changed: ids gone or with no own mode are skipped. */
    useGlobalPermissionMode(ids: string[]): Tree[] {
      const changed = new Set(
        db
          .update(trees)
          .set({permissionMode: null})
          .where(and(inArray(trees.id, ids), isNotNull(trees.permissionMode)))
          .returning({id: trees.id})
          .all()
          .map(row => row.id)
      )

      return [...new Set(ids)].flatMap(id =>
        changed.has(id) ? (get(id) ?? []) : []
      )
    },

    revokeGrant(id: string, grant: ApprovalGrant): Tree | null {
      const tree = get(id)

      if (!tree) return null

      saveGrants(
        db,
        id,
        tree.grants.filter(kept => !sameGrant(kept, grant))
      )

      return get(id)
    },

    setTools(id: string, changes: Partial<TreeTools>): Tree | null {
      if (Object.keys(changes).length === 0) return get(id)

      return updated(
        db
          .update(trees)
          .set(changes)
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    setMcpServer(id: string, serverId: string, on: boolean): Tree | null {
      if (!get(id)) return null

      if (on) {
        db.insert(treeMcpServers)
          .values({treeId: id, serverId})
          .onConflictDoNothing()
          .run()
      } else {
        db.delete(treeMcpServers)
          .where(
            and(
              eq(treeMcpServers.treeId, id),
              eq(treeMcpServers.serverId, serverId)
            )
          )
          .run()
      }

      return get(id)
    },

    switchSkills(
      id: string,
      {on, off}: {on: SkillRef[]; off: SkillRef[]}
    ): Tree | null {
      if (!get(id)) return null

      db.transaction(tx => {
        switchSkillsOff(tx, id, off)
        switchSkillsOn(tx, id, on)
      })

      return get(id)
    },

    /**
     * Every one of the Plugin's Skills, named here, its MCP servers and its
     * record of being on whole.
     */
    setPlugin(
      id: string,
      plugin: {id: string; skillNames: string[]},
      on: boolean
    ): Tree | null {
      if (!get(id)) return null

      const switched = {treeId: id, pluginId: plugin.id}

      db.transaction(tx => {
        if (on) {
          switchSkillsOn(
            tx,
            id,
            plugin.skillNames.map(name => ({pluginId: plugin.id, name}))
          )
        } else {
          switchPluginSkillsOff(tx, switched, null)
        }

        setPluginServers(tx, switched, on)
        setPluginWhole(tx, switched, on)
      })

      return get(id)
    },

    setPluginWhole(id: string, pluginId: string, whole: boolean): Tree | null {
      if (!get(id)) return null

      setPluginWhole(db, {treeId: id, pluginId}, whole)

      return get(id)
    },

    markSeen(id: string): {tree: Tree; changed: boolean} | null {
      const changed = db
        .update(trees)
        .set({unseenFailure: false})
        .where(and(eq(trees.id, id), eq(trees.unseenFailure, true)))
        .returning({id: trees.id})
        .get()

      const tree = get(id)

      return tree && {tree, changed: changed !== undefined}
    },

    markFailed(id: string): Tree | null {
      return updated(
        db
          .update(trees)
          .set({unseenFailure: true})
          .where(eq(trees.id, id))
          .returning({id: trees.id})
          .get()
      )
    },

    delete(id: string): void {
      db.delete(trees).where(eq(trees.id, id)).run()
    },
  }
}

export function createTreeRows(
  store: Trees,
  publish: (event: AppEvent) => void
) {
  function changed(tree: Tree | null) {
    if (tree) publish({type: 'TREE_CHANGED', tree})
  }

  return {
    turnsChanged: (treeId: string) => changed(store.get(treeId)),

    replyFinished({treeId, status}: {treeId: string; status: ReplyStatus}) {
      if (status === 'failed') changed(store.markFailed(treeId))
    },
  }
}
