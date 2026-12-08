import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {
  McpServerConfig,
  McpServerDraft,
  McpTransport,
} from '@uz/contract/mcp-servers'
import type {PluginEntry, PluginFound} from '@uz/contract/skills'

import {schema} from '#modules/database/main'
import {heldForReview} from '#modules/mcp-servers/main'
import {McpTransportSchema, newMcpServerId} from '@uz/contract/mcp-servers'
import {asc, count, eq, inArray, sql} from 'drizzle-orm'
import {isDeepStrictEqual} from 'node:util'

import {AlreadyAddedError} from './library'
import {readPlugin} from './plugin'
import {namespacesOf, renamed} from './skill-namespaces'

const {plugins, mcpServers, treeMcpServers, treePlugins, treePluginSkills} =
  schema

type PluginRow = typeof plugins.$inferSelect

type ServerRow = typeof mcpServers.$inferSelect

type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>

const byCreation = [asc(plugins.createdAt), asc(sql`${plugins}.rowid`)]

const serversByCreation = [
  asc(mcpServers.createdAt),
  asc(sql`${mcpServers}.rowid`),
]

/** What a Plugin has that its last scan didn't find. */
export interface Gained {
  plugin: PluginRow
  skills: string[]
  servers: string[]
}

export interface Rescanned {
  changed: boolean
  /** Trees that lost a server gone from its Plugin, or got one it gained. */
  treeIds: string[]
  staleServerIds: string[]
  /** Plugins with a Skill whose name on Codex changed. */
  renamedIds: string[]
  gained: Gained[]
}

const NOTHING_RESCANNED: Rescanned = {
  changed: false,
  treeIds: [],
  staleServerIds: [],
  renamedIds: [],
  gained: [],
}

function read(folder: string, env: Environment) {
  try {
    return readPlugin(folder, env)
  } catch {
    return null
  }
}

function configOf(row: ServerRow): McpServerConfig {
  return {id: row.serverId, transport: McpTransportSchema.parse(row.transport)}
}

function takenIds(db: Writer) {
  return new Set(
    db
      .select({serverId: mcpServers.serverId})
      .from(mcpServers)
      .all()
      .map(row => row.serverId)
  )
}

/** `seen`: the user saw it as it is now, when adding the Plugin. */
function insertServer(
  db: Writer,
  plugin: Pick<PluginRow, 'id' | 'name' | 'onInNewTrees'>,
  {name, transport}: McpServerDraft,
  {now, seen}: {now: Date; seen: boolean}
) {
  return db
    .insert(mcpServers)
    .values({
      serverId: newMcpServerId(`${plugin.name} ${name}`, takenIds(db)),
      name,
      transport,
      onInNewTrees: plugin.onInNewTrees,
      pluginId: plugin.id,
      acceptedTransport: seen || transport.type !== 'stdio' ? transport : null,
      createdAt: now,
    })
    .returning()
    .get()
}

function wholeIn(db: Writer, pluginId: string) {
  return db
    .select({treeId: treePlugins.treeId})
    .from(treePlugins)
    .where(eq(treePlugins.pluginId, pluginId))
    .all()
    .map(row => row.treeId)
}

/** A held one comes on there once accepted. */
function switchOnWhereWhole(db: Writer, row: ServerRow) {
  const treeIds = wholeIn(db, row.pluginId ?? '')

  if (treeIds.length > 0) {
    db.insert(treeMcpServers)
      .values(treeIds.map(treeId => ({treeId, serverId: row.serverId})))
      .run()
  }

  return treeIds
}

function deleteServers(db: Writer, gone: ServerRow[]) {
  const serverIds = gone.map(row => row.serverId)

  if (serverIds.length === 0) return []

  const treeIds = db
    .select({treeId: treeMcpServers.treeId})
    .from(treeMcpServers)
    .where(inArray(treeMcpServers.serverId, serverIds))
    .all()
    .map(row => row.treeId)

  db.delete(mcpServers).where(inArray(mcpServers.serverId, serverIds)).run()

  return treeIds
}

function updateServer(db: Writer, row: ServerRow, transport: McpTransport) {
  if (isDeepStrictEqual(McpTransportSchema.parse(row.transport), transport)) {
    return false
  }

  db.update(mcpServers)
    .set({transport})
    .where(eq(mcpServers.serverId, row.serverId))
    .run()

  return true
}

function rows(db: Writer) {
  return db
    .select()
    .from(plugins)
    .orderBy(...byCreation)
    .all()
}

function serversOf(db: Writer, pluginId: string) {
  return db
    .select()
    .from(mcpServers)
    .where(eq(mcpServers.pluginId, pluginId))
    .orderBy(...serversByCreation)
    .all()
}

function rescanSkills(tx: Writer, plugin: PluginRow, found: PluginFound) {
  const names = found.skills.map(skill => skill.name)

  if (isDeepStrictEqual(names, plugin.skillNames)) return null

  tx.update(plugins)
    .set({skillNames: names})
    .where(eq(plugins.id, plugin.id))
    .run()

  return names.filter(name => !plugin.skillNames.includes(name))
}

function rescanOne(
  tx: Writer,
  plugin: PluginRow,
  {env, now}: {env: Environment; now: Date}
): Rescanned {
  const found = read(plugin.folder, env)

  if (!found) return NOTHING_RESCANNED

  const outcome: Rescanned = {
    changed: false,
    treeIds: [],
    staleServerIds: [],
    renamedIds: [],
    gained: [],
  }

  const skillNamespaces = namespacesOf(found.skills)
  const named = {...plugin, name: found.name, skillNamespaces}

  if (
    found.name !== plugin.name ||
    !isDeepStrictEqual(skillNamespaces, plugin.skillNamespaces)
  ) {
    tx.update(plugins)
      .set({name: found.name, skillNamespaces})
      .where(eq(plugins.id, plugin.id))
      .run()
    outcome.changed = true
  }

  if (renamed(plugin, skillNamespaces)) outcome.renamedIds = [plugin.id]

  const newSkills = rescanSkills(tx, plugin, found)
  outcome.changed ||= newSkills !== null

  const held = serversOf(tx, plugin.id)
  const newServers: string[] = []

  for (const server of found.mcpServers) {
    const row = held.find(each => each.name === server.name)

    if (!row) {
      const inserted = insertServer(tx, plugin, server, {now, seen: false})
      outcome.treeIds.push(...switchOnWhereWhole(tx, inserted))
      newServers.push(server.name)
      outcome.changed = true
    } else if (updateServer(tx, row, server.transport)) {
      outcome.staleServerIds.push(row.serverId)
      outcome.changed = true
    }
  }

  const gone = held.filter(
    row => !found.mcpServers.some(server => server.name === row.name)
  )

  outcome.treeIds.push(...deleteServers(tx, gone))
  outcome.staleServerIds.push(...gone.map(row => row.serverId))
  outcome.changed ||= gone.length > 0

  if ((newSkills ?? []).length > 0 || newServers.length > 0) {
    outcome.gained = [
      {plugin: named, skills: newSkills ?? [], servers: newServers},
    ]
  }

  return outcome
}

export function createPluginRows(db: Database) {
  function treesWith(serverId: string) {
    return (
      db
        .select({trees: count()})
        .from(treeMcpServers)
        .where(eq(treeMcpServers.serverId, serverId))
        .get()?.trees ?? 0
    )
  }

  function entryOf(row: PluginRow, env: Environment): PluginEntry {
    const found = read(row.folder, env)

    return {
      id: row.id,
      folder: row.folder,
      name: row.name,
      onInNewTrees: row.onInNewTrees,
      skills: found?.skills ?? [],
      mcpServers: serversOf(db, row.id).map(server => ({
        id: server.serverId,
        name: server.name,
        transport: McpTransportSchema.parse(server.transport),
        toReview: heldForReview(server),
        onInTrees: treesWith(server.serverId),
      })),
      unsupported: found?.unsupported ?? [],
      missing: found === null,
    }
  }

  function entry(id: string, env: Environment) {
    const row = db.select().from(plugins).where(eq(plugins.id, id)).get()

    return row ? entryOf(row, env) : null
  }

  return {
    list: (env: Environment) => rows(db).map(row => entryOf(row, env)),

    entry,

    /** Oldest first. */
    scanned(env: Environment) {
      return rows(db).map(({id, name, onInNewTrees, createdAt, folder}) => ({
        id,
        folder,
        name,
        onInNewTrees,
        createdAt,
        skills: read(folder, env)?.skills ?? [],
      }))
    },

    row: (id: string) =>
      db.select().from(plugins).where(eq(plugins.id, id)).get() ?? null,

    /** Null for a library server's. */
    pluginOfServer(serverId: string) {
      return (
        db
          .select({pluginId: mcpServers.pluginId})
          .from(mcpServers)
          .where(eq(mcpServers.serverId, serverId))
          .get()?.pluginId ?? null
      )
    },

    /** On in new Trees, and off in every Tree already made (ADR 0023). */
    add(found: PluginFound, now: Date) {
      return db.transaction(tx => {
        const taken = tx
          .select({id: plugins.id})
          .from(plugins)
          .where(eq(plugins.folder, found.folder))
          .get()

        if (taken) {
          throw new AlreadyAddedError('That Plugin is already in the library.')
        }

        const plugin = tx
          .insert(plugins)
          .values({
            folder: found.folder,
            name: found.name,
            skillNames: found.skills.map(skill => skill.name),
            skillNamespaces: namespacesOf(found.skills),
            onInNewTrees: true,
            createdAt: now,
          })
          .returning()
          .get()

        const servers = found.mcpServers.map(server =>
          insertServer(tx, plugin, server, {now, seen: true})
        )

        return {
          id: plugin.id,
          servers: servers.filter(row => !heldForReview(row)).map(configOf),
        }
      })
    },

    /** Its servers' too; the servers it now has on, for a status check. */
    setOnInNewTrees(id: string, on: boolean): McpServerConfig[] | null {
      return db.transaction(tx => {
        const row = tx
          .update(plugins)
          .set({onInNewTrees: on})
          .where(eq(plugins.id, id))
          .returning({id: plugins.id})
          .get()

        if (!row) return null

        tx.update(mcpServers)
          .set({onInNewTrees: on})
          .where(eq(mcpServers.pluginId, id))
          .run()

        return on
          ? serversOf(tx, id)
              .filter(server => !heldForReview(server))
              .map(configOf)
          : []
      })
    },

    /** Null for a Plugin the library doesn't have. */
    delete(id: string): {treeIds: string[]; serverIds: string[]} | null {
      return db.transaction(tx => {
        const servers = serversOf(tx, id)

        const treeIds = tx
          .select({treeId: treeMcpServers.treeId})
          .from(treeMcpServers)
          .innerJoin(
            mcpServers,
            eq(mcpServers.serverId, treeMcpServers.serverId)
          )
          .where(eq(mcpServers.pluginId, id))
          .all()
          .map(row => row.treeId)

        const pluginTrees = tx
          .select({treeId: treePluginSkills.treeId})
          .from(treePluginSkills)
          .where(eq(treePluginSkills.pluginId, id))
          .all()
          .map(row => row.treeId)

        const deleted = tx
          .delete(plugins)
          .where(eq(plugins.id, id))
          .returning({id: plugins.id})
          .get()

        if (!deleted) return null

        return {
          treeIds: [
            ...new Set([...treeIds, ...pluginTrees, ...wholeIn(tx, id)]),
          ].toSorted(),
          serverIds: servers.map(server => server.serverId),
        }
      })
    },

    /** The servers it held for review, now accepted as they are. */
    acceptChanges(id: string): McpServerConfig[] | null {
      if (!db.select().from(plugins).where(eq(plugins.id, id)).get()) {
        return null
      }

      const toAccept = serversOf(db, id).filter(server => heldForReview(server))

      for (const server of toAccept) {
        db.update(mcpServers)
          .set({acceptedTransport: server.transport})
          .where(eq(mcpServers.serverId, server.serverId))
          .run()
      }

      return toAccept.map(configOf)
    },

    /** Reads each Plugin's servers again; a server gone from it is deleted. */
    rescan(env: Environment, now: Date): Rescanned {
      return db.transaction(tx =>
        rows(tx)
          .map(plugin => rescanOne(tx, plugin, {env, now}))
          .reduce(
            (all, one) => ({
              changed: all.changed || one.changed,
              treeIds: [
                ...new Set([...all.treeIds, ...one.treeIds]),
              ].toSorted(),
              staleServerIds: [...all.staleServerIds, ...one.staleServerIds],
              renamedIds: [...all.renamedIds, ...one.renamedIds],
              gained: [...all.gained, ...one.gained],
            }),
            NOTHING_RESCANNED
          )
      )
    },
  }
}
