import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {AppEvent} from '@uz/contract/events'
import type {McpSignInRequest, SignInRequest} from '@uz/contract/host'
import type {
  McpImportSource,
  McpServerConfig,
  McpServerDraft,
  McpServerEntry,
  McpServerLibrary,
} from '@uz/contract/mcp-servers'
import type {McpServerStatusEvent, ProviderId} from '@uz/contract/providers'
import type {z} from 'zod'

import {schema} from '#modules/database/main'
import {loginEnvironmentOnce} from '#modules/login-shell/main'
import {McpTransportSchema, newMcpServerId} from '@uz/contract/mcp-servers'
import {asc, eq, sql} from 'drizzle-orm'

import {importMcpServers} from './import'

const {mcpServers, treeMcpServers} = schema

type ServerRow = typeof mcpServers.$inferSelect

function toEntry({serverId, name, transport, onInNewTrees}: ServerRow) {
  return {
    id: serverId,
    name,
    transport: McpTransportSchema.parse(transport),
    onInNewTrees,
  } satisfies McpServerEntry
}

const byCreation = [asc(mcpServers.createdAt), asc(sql`${mcpServers}.rowid`)]

/** Built from the library at each Reply, so an edit reaches every Tree. */
export function mcpServerConfigs(
  db: Database,
  treeId: string
): McpServerConfig[] {
  return db
    .select({id: mcpServers.serverId, transport: mcpServers.transport})
    .from(treeMcpServers)
    .innerJoin(mcpServers, eq(mcpServers.serverId, treeMcpServers.serverId))
    .where(eq(treeMcpServers.treeId, treeId))
    .orderBy(...byCreation)
    .all()
    .map(({id, transport}) => ({
      id,
      transport: McpTransportSchema.parse(transport),
    }))
}

export type McpServers = ReturnType<typeof createMcpServers>

export function createMcpServers(db: Database) {
  function entry(id: string): McpServerEntry | null {
    const row = db
      .select()
      .from(mcpServers)
      .where(eq(mcpServers.serverId, id))
      .get()

    return row ? toEntry(row) : null
  }

  return {
    list(): McpServerLibrary {
      return {
        entries: db
          .select()
          .from(mcpServers)
          .orderBy(...byCreation)
          .all()
          .map(toEntry),
      }
    },

    entry,

    /** On in new Trees, and off in every Tree already made (ADR 0023). */
    add(drafts: McpServerDraft[], now: Date): McpServerEntry[] {
      return db.transaction(tx => {
        const taken = new Set(
          tx
            .select({serverId: mcpServers.serverId})
            .from(mcpServers)
            .all()
            .map(row => row.serverId)
        )

        return drafts.map(({name, transport}) => {
          const id = newMcpServerId(name, taken)
          taken.add(id)

          return toEntry(
            tx
              .insert(mcpServers)
              .values({
                serverId: id,
                name,
                transport,
                onInNewTrees: true,
                createdAt: now,
              })
              .returning()
              .get()
          )
        })
      })
    },

    update(id: string, {name, transport}: McpServerDraft) {
      const row = db
        .update(mcpServers)
        .set({name, transport})
        .where(eq(mcpServers.serverId, id))
        .returning()
        .get()

      return row ? toEntry(row) : null
    },

    setOnInNewTrees(id: string, on: boolean) {
      const row = db
        .update(mcpServers)
        .set({onInNewTrees: on})
        .where(eq(mcpServers.serverId, id))
        .returning()
        .get()

      return row ? toEntry(row) : null
    },

    /** Null for an entry the library doesn't have. */
    delete(id: string): {treeIds: string[]} | null {
      return db.transaction(tx => {
        const treeIds = tx
          .select({treeId: treeMcpServers.treeId})
          .from(treeMcpServers)
          .where(eq(treeMcpServers.serverId, id))
          .orderBy(asc(treeMcpServers.treeId))
          .all()
          .map(row => row.treeId)

        const deleted = tx
          .delete(mcpServers)
          .where(eq(mcpServers.serverId, id))
          .returning({id: mcpServers.id})
          .get()

        return deleted ? {treeIds} : null
      })
    },
  }
}

type McpServerStatus = z.infer<typeof McpServerStatusEvent>

/** The newest status of each server on each Provider, for the SNAPSHOT. */
export function createMcpServerStatus(publish: (event: AppEvent) => void) {
  const newest = new Map<string, McpServerStatus>()

  return {
    apply: (status: McpServerStatus) => {
      newest.set(JSON.stringify([status.provider, status.serverId]), status)
      publish(status)
    },

    /** A new entry can take a deleted one's id. */
    forget: (serverId: string) => {
      for (const [key, status] of newest) {
        if (status.serverId === serverId) newest.delete(key)
      }
    },

    list: () => [...newest.values()],
  }
}

interface McpOptions {
  db: Database
  publish: (event: AppEvent) => void
  home: string
  /** Read on the first import, and once per launch. */
  readEnvironment: () => Promise<Environment>
  vendorProgramFor: (provider: ProviderId) => SignInRequest
  signIn: (provider: ProviderId, request: McpSignInRequest) => Promise<void>
  cancelSignIn: (provider: ProviderId, serverId: string) => void
}

export type Mcp = ReturnType<typeof createMcp>

export function createMcp({
  db,
  publish,
  home,
  readEnvironment,
  vendorProgramFor,
  signIn,
  cancelSignIn,
}: McpOptions) {
  const library = createMcpServers(db)
  const status = createMcpServerStatus(publish)
  const environment = loginEnvironmentOnce(readEnvironment)

  return {
    library,

    snapshot: () => ({
      mcpServers: library.list(),
      mcpServerStatus: status.list(),
    }),

    statusChanged: status.apply,

    forgetStatus: status.forget,

    import: async (from: McpImportSource) =>
      importMcpServers(from, {home, env: await environment()}),

    signIn: async (provider: ProviderId, server: McpServerConfig) =>
      signIn(provider, {server, vendorProgram: vendorProgramFor(provider)}),

    cancelSignIn,
  }
}
