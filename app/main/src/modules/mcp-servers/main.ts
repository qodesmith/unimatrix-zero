import type {Database} from '#modules/database/main'
import type {Environment} from '#modules/login-shell/main'
import type {AppEvent} from '@uz/contract/events'
import type {
  McpCheckRequest,
  McpSignInRequest,
  SignInRequest,
} from '@uz/contract/host'
import type {
  McpImportSource,
  McpMissingProgram,
  McpServerConfig,
  McpServerDraft,
  McpServerEntry,
  McpServerLibrary,
} from '@uz/contract/mcp-servers'
import type {McpServerStatus, ProviderId} from '@uz/contract/providers'

import {schema} from '#modules/database/main'
import {McpTransportSchema, newMcpServerId} from '@uz/contract/mcp-servers'
import {and, asc, eq, isNotNull, isNull, or, sql} from 'drizzle-orm'
import {isDeepStrictEqual} from 'node:util'

import {importMcpServers} from './import'
import {missingProgram} from './missing-program'

export type {ServerFound} from './found'

export {wholeServer} from './found'

/** One server written as Claude Code's settings hold it. */
export {serverFound as claudeCodeServer} from './from-claude-code'

const {mcpServers, treeMcpServers} = schema

type LibraryChanged = Extract<AppEvent, {type: 'MCP_SERVERS_CHANGED'}>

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

const inLibrary = isNull(mcpServers.pluginId)

const configColumns = {
  id: mcpServers.serverId,
  transport: mcpServers.transport,
  pluginId: mcpServers.pluginId,
  acceptedTransport: mcpServers.acceptedTransport,
}

type ConfigRow = Pick<ServerRow, 'pluginId' | 'transport' | 'acceptedTransport'>

/**
 * A Plugin's local server the user hasn't accepted in this form: off
 * everywhere.
 */
export function heldForReview({
  pluginId,
  transport,
  acceptedTransport,
}: ConfigRow) {
  if (pluginId === null) return false

  const current = McpTransportSchema.parse(transport)

  return (
    current.type === 'stdio' && !isDeepStrictEqual(current, acceptedTransport)
  )
}

function usable(rows: (ConfigRow & {id: string})[]): McpServerConfig[] {
  return rows.flatMap(row =>
    heldForReview(row)
      ? []
      : [{id: row.id, transport: McpTransportSchema.parse(row.transport)}]
  )
}

/** Built from the library at each Reply, so an edit reaches every Tree. */
export function mcpServerConfigs(
  db: Database,
  treeId: string
): McpServerConfig[] {
  return usable(
    db
      .select(configColumns)
      .from(treeMcpServers)
      .innerJoin(mcpServers, eq(mcpServers.serverId, treeMcpServers.serverId))
      .where(eq(treeMcpServers.treeId, treeId))
      .orderBy(...byCreation)
      .all()
  )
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
    /** A Plugin's servers show under their Plugin instead. */
    list(): McpServerLibrary {
      return {
        entries: db
          .select()
          .from(mcpServers)
          .where(inLibrary)
          .orderBy(...byCreation)
          .all()
          .map(toEntry),
      }
    },

    /** Any server, a Plugin's included. */
    entry,

    /** The library's and every Plugin's. */
    all(): McpServerEntry[] {
      return db
        .select()
        .from(mcpServers)
        .orderBy(...byCreation)
        .all()
        .map(toEntry)
    },

    /** Each server switched on in some Tree or on in new Trees, once. */
    inUse(): McpServerConfig[] {
      return usable(
        db
          .selectDistinct(configColumns)
          .from(mcpServers)
          .leftJoin(
            treeMcpServers,
            eq(treeMcpServers.serverId, mcpServers.serverId)
          )
          .where(
            or(
              eq(mcpServers.onInNewTrees, true),
              isNotNull(treeMcpServers.serverId)
            )
          )
          .orderBy(...byCreation)
          .all()
      )
    },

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
        .where(and(eq(mcpServers.serverId, id), inLibrary))
        .returning()
        .get()

      return row ? toEntry(row) : null
    },

    setOnInNewTrees(id: string, on: boolean) {
      const row = db
        .update(mcpServers)
        .set({onInNewTrees: on})
        .where(and(eq(mcpServers.serverId, id), inLibrary))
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
          .where(and(eq(mcpServers.serverId, id), inLibrary))
          .returning({id: mcpServers.id})
          .get()

        return deleted ? {treeIds} : null
      })
    },
  }
}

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
  /** The login shell's, read once at launch. */
  environment: Promise<Environment>
  platform: NodeJS.Platform
  vendorProgramFor: (provider: ProviderId) => SignInRequest
  signIn: (provider: ProviderId, request: McpSignInRequest) => Promise<void>
  cancelSignIn: (provider: ProviderId, serverId: string) => void
  /** Connected, with their host ready. */
  readyProviders: () => ProviderId[]
  checkStatus: (provider: ProviderId, request: McpCheckRequest) => void
}

export type Mcp = ReturnType<typeof createMcp>

export function createMcp({
  db,
  publish,
  home,
  environment,
  platform,
  vendorProgramFor,
  signIn,
  cancelSignIn,
  readyProviders,
  checkStatus,
}: McpOptions) {
  const library = createMcpServers(db)
  const status = createMcpServerStatus(publish)
  let loginEnvironment: Environment | null = null

  function missingPrograms(): McpMissingProgram[] {
    const env = loginEnvironment

    if (!env) return []

    return library.all().flatMap(({id, transport}) => {
      const program = missingProgram(transport, env, platform)

      return program ? [{serverId: id, program}] : []
    })
  }

  function snapshot() {
    return {
      mcpServers: library.list(),
      mcpServerStatus: status.list(),
      missingPrograms: missingPrograms(),
    }
  }

  function libraryChanged(): LibraryChanged {
    return {type: 'MCP_SERVERS_CHANGED', ...snapshot()}
  }

  async function publishOnceRead() {
    loginEnvironment = await environment
    publish(libraryChanged())
  }

  void publishOnceRead()

  function checkOn(provider: ProviderId, servers: McpServerConfig[]) {
    if (servers.length === 0) return

    try {
      checkStatus(provider, {
        servers,
        vendorProgram: vendorProgramFor(provider),
      })
    } catch {
      // A host that stopped checks every switched-on server once it is ready.
    }
  }

  return {
    library,

    snapshot,

    libraryChanged,

    /** A check can outlive its server's delete, and the id can be reused. */
    statusChanged: (next: McpServerStatus) => {
      if (library.entry(next.serverId)) status.apply(next)
    },

    forgetStatus: status.forget,

    import: async (from: McpImportSource) =>
      importMcpServers(from, {home, env: await environment}),

    signIn: async (provider: ProviderId, server: McpServerConfig) =>
      signIn(provider, {server, vendorProgram: vendorProgramFor(provider)}),

    cancelSignIn,

    /** Reads each server's status on every ready Provider, with no Prompt. */
    check(servers: McpServerConfig[]) {
      for (const provider of readyProviders()) checkOn(provider, servers)
    },

    /** Statuses live in memory alone, so each is read again at launch. */
    providerReady(provider: ProviderId) {
      checkOn(provider, library.inUse())
    },
  }
}
