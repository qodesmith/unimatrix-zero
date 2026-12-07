import type {Database} from '#modules/database/main'
import type {FolderSkillRef, PluginSkillRef} from '@uz/contract/skills'
import type {Tree} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {FolderSkillRefSchema, PluginSkillRefSchema} from '@uz/contract/skills'
import {and, eq, inArray, sql} from 'drizzle-orm'
import {z} from 'zod'

const {
  trees,
  mcpServers,
  treeMcpServers,
  skillFolders,
  plugins,
  treeSkills,
  treePluginSkills,
  treePlugins,
} = schema

export const FolderSkillsSchema = z.array(FolderSkillRefSchema)

export const PluginSkillsSchema = z.array(PluginSkillRefSchema)

export const folderSkills = sql<string>`(
  select json_group_array(json_object('folderId', folder_id, 'name', name))
  from (
    select ${treeSkills.skillFolderId} as folder_id, ${treeSkills.name} as name
    from ${treeSkills}
    join ${skillFolders} on ${skillFolders.id} = ${treeSkills.skillFolderId}
    where ${treeSkills.treeId} = ${trees.id}
    order by ${skillFolders.createdAt}, ${skillFolders}.rowid, ${treeSkills.name}
  )
)`

export const pluginSkills = sql<string>`(
  select json_group_array(json_object('pluginId', plugin_id, 'name', name))
  from (
    select ${treePluginSkills.pluginId} as plugin_id,
      ${treePluginSkills.name} as name
    from ${treePluginSkills}
    join ${plugins} on ${plugins.id} = ${treePluginSkills.pluginId}
    where ${treePluginSkills.treeId} = ${trees.id}
    order by ${plugins.createdAt}, ${plugins}.rowid, ${treePluginSkills.name}
  )
)`

export const WholePluginIdsSchema = z.array(z.uuid())

export const wholePluginIds = sql<string>`(
  select json_group_array(plugin_id) from (
    select ${treePlugins.pluginId} as plugin_id from ${treePlugins}
    join ${plugins} on ${plugins.id} = ${treePlugins.pluginId}
    where ${treePlugins.treeId} = ${trees.id}
    order by ${plugins.createdAt}, ${plugins}.rowid
  )
)`

/** The Skills a new Tree starts with: each library's "On in new Trees". */
export type NewTreeSkills = Pick<
  Tree,
  'folderSkills' | 'pluginSkills' | 'wholePluginIds'
>

export const NO_SKILLS: NewTreeSkills = {
  folderSkills: [],
  pluginSkills: [],
  wholePluginIds: [],
}

type Writer = Pick<Database, 'insert' | 'delete' | 'select'>

export function insertNewTreeSkills(
  db: Writer,
  treeId: string,
  skills: NewTreeSkills
) {
  switchSkillsOn(db, treeId, [...skills.folderSkills, ...skills.pluginSkills])

  for (const pluginId of skills.wholePluginIds) {
    setPluginWhole(db, {treeId, pluginId}, true)
  }
}

export type SkillRef = FolderSkillRef | PluginSkillRef

export function switchSkillsOn(db: Writer, treeId: string, refs: SkillRef[]) {
  const ofFolders = refs.flatMap(ref =>
    'folderId' in ref
      ? [{treeId, skillFolderId: ref.folderId, name: ref.name}]
      : []
  )

  const ofPlugins = refs.flatMap(ref =>
    'pluginId' in ref ? [{treeId, ...ref}] : []
  )

  if (ofFolders.length > 0) {
    db.insert(treeSkills).values(ofFolders).onConflictDoNothing().run()
  }

  if (ofPlugins.length > 0) {
    db.insert(treePluginSkills).values(ofPlugins).onConflictDoNothing().run()
  }
}

export function switchSkillsOff(db: Writer, treeId: string, refs: SkillRef[]) {
  for (const ref of refs) {
    if ('folderId' in ref) {
      db.delete(treeSkills)
        .where(
          and(
            eq(treeSkills.treeId, treeId),
            eq(treeSkills.skillFolderId, ref.folderId),
            eq(treeSkills.name, ref.name)
          )
        )
        .run()
    } else {
      switchPluginSkillsOff(db, {treeId, pluginId: ref.pluginId}, [ref.name])
    }
  }
}

interface Switched {
  treeId: string
  pluginId: string
}

/** Every one of the Plugin's when `names` is null. */
export function switchPluginSkillsOff(
  db: Writer,
  {treeId, pluginId}: Switched,
  names: string[] | null
) {
  const ofPlugin = and(
    eq(treePluginSkills.treeId, treeId),
    eq(treePluginSkills.pluginId, pluginId)
  )

  db.delete(treePluginSkills)
    .where(
      names === null
        ? ofPlugin
        : and(ofPlugin, inArray(treePluginSkills.name, names))
    )
    .run()
}

export function setPluginWhole(
  db: Writer,
  {treeId, pluginId}: Switched,
  whole: boolean
) {
  if (whole) {
    db.insert(treePlugins)
      .values({treeId, pluginId})
      .onConflictDoNothing()
      .run()
  } else {
    db.delete(treePlugins)
      .where(
        and(eq(treePlugins.treeId, treeId), eq(treePlugins.pluginId, pluginId))
      )
      .run()
  }
}

export function setPluginServers(
  db: Writer,
  {treeId, pluginId}: Switched,
  on: boolean
) {
  const serverIds = db
    .select({serverId: mcpServers.serverId})
    .from(mcpServers)
    .where(eq(mcpServers.pluginId, pluginId))
    .all()
    .map(row => row.serverId)

  if (serverIds.length === 0) return

  if (on) {
    db.insert(treeMcpServers)
      .values(serverIds.map(serverId => ({treeId, serverId})))
      .onConflictDoNothing()
      .run()
  } else {
    db.delete(treeMcpServers)
      .where(
        and(
          eq(treeMcpServers.treeId, treeId),
          inArray(treeMcpServers.serverId, serverIds)
        )
      )
      .run()
  }
}
