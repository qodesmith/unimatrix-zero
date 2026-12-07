import type {Database} from '#modules/database/main'
import type {Tree} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {PluginSkillRefSchema, SkillNameSchema} from '@uz/contract/skills'
import {and, eq, inArray, sql} from 'drizzle-orm'
import {z} from 'zod'

const {
  trees,
  mcpServers,
  treeMcpServers,
  plugins,
  treeSkills,
  treePluginSkills,
} = schema

export const SkillNamesSchema = z.array(SkillNameSchema)

export const PluginSkillsSchema = z.array(PluginSkillRefSchema)

export const skillNames = sql<string>`(
  select json_group_array(name) from (
    select ${treeSkills.name} as name from ${treeSkills}
    where ${treeSkills.treeId} = ${trees.id}
    order by ${treeSkills.name}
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

/** The Skills a new Tree starts with: each library's "On in new Trees". */
export type NewTreeSkills = Pick<Tree, 'skillNames' | 'pluginSkills'>

export const NO_SKILLS: NewTreeSkills = {skillNames: [], pluginSkills: []}

type Writer = Pick<Database, 'insert' | 'delete' | 'select'>

export function insertNewTreeSkills(
  db: Writer,
  treeId: string,
  skills: NewTreeSkills
) {
  if (skills.skillNames.length > 0) {
    db.insert(treeSkills)
      .values(skills.skillNames.map(name => ({treeId, name})))
      .onConflictDoNothing()
      .run()
  }

  if (skills.pluginSkills.length > 0) {
    db.insert(treePluginSkills)
      .values(skills.pluginSkills.map(skill => ({treeId, ...skill})))
      .onConflictDoNothing()
      .run()
  }
}

export function setSkill(
  db: Writer,
  treeId: string,
  {name, on}: {name: string; on: boolean}
) {
  if (on) {
    db.insert(treeSkills).values({treeId, name}).onConflictDoNothing().run()
  } else {
    db.delete(treeSkills)
      .where(and(eq(treeSkills.treeId, treeId), eq(treeSkills.name, name)))
      .run()
  }
}

interface Switched {
  treeId: string
  pluginId: string
}

export function switchPluginSkillsOn(
  db: Writer,
  {treeId, pluginId}: Switched,
  names: string[]
) {
  if (names.length === 0) return

  db.insert(treePluginSkills)
    .values(names.map(name => ({treeId, pluginId, name})))
    .onConflictDoNothing()
    .run()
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
