import type {WhenIdle} from '#modules/idle/main'
import type {ReplyRequest, SessionRef} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {PermissionMode} from '@uz/contract/permissions'
import type {CompactionSettings} from '@uz/contract/settings'
import type {TreeTools} from '@uz/contract/tools'

import {TreeToolsSchema} from '@uz/contract/tools'
import {isDeepStrictEqual} from 'node:util'

export const IDLE_CLOSE_MS = 10 * 60 * 1000

export const MAX_WARM = 6

/**
 * Whether `claude` reads each switch. A flip of one it doesn't read keeps a
 * warm session.
 */
const CLAUDE_READS: Record<keyof TreeTools, boolean> = {
  webSearch: true,
  claudeConnectors: true,
  claudeBuiltInSkills: true,
  chatgptBuiltInSkills: false,
  chatgptRemotePlugins: false,
}

const CLAUDE_TOOLS = TreeToolsSchema.keyof().options.filter(
  key => CLAUDE_READS[key]
)

function byId(servers: McpServerConfig[]) {
  return Object.fromEntries(servers.map(({id, transport}) => [id, transport]))
}

export interface WarmSession {
  readonly sessionId: string | null
  readonly messageId: string | null
  readonly model: string
  readonly compactionSettings: CompactionSettings
  readonly systemPrompt: string
  readonly tools: TreeTools
  readonly mcpServers: McpServerConfig[]
  readonly permissionMode: PermissionMode
  close(): Promise<void>
  abort(): Promise<void>
}

interface WarmOptions {
  whenIdle: WhenIdle
  max: number
  resolveModel: (id: string) => string
}

/**
 * Idle sessions close when `whenIdle` says, longest idle first past `max`. One
 * writing a Reply never closes, so more than `max` can be open.
 */
export function createWarmSessions<Session extends WarmSession>({
  whenIdle,
  max,
  resolveModel,
}: WarmOptions) {
  const open = new Set<Session>()
  const idle = new Map<Session, () => void>()
  const closeOnRelease = new Set<Session>()
  const closing = new Map<string, Set<Promise<void>>>()

  function wake(session: Session) {
    idle.get(session)?.()
    idle.delete(session)
  }

  function forget(session: Session) {
    wake(session)
    open.delete(session)
    closeOnRelease.delete(session)
  }

  function close(session: Session, how: 'close' | 'abort' = 'close') {
    forget(session)
    const ending = how === 'abort' ? session.abort() : session.close()
    const closed = ending.catch(() => undefined)
    const {sessionId} = session

    if (sessionId !== null) void track(sessionId, closed)
  }

  async function track(sessionId: string, closed: Promise<void>) {
    const all = closing.get(sessionId) ?? new Set()

    all.add(closed)
    closing.set(sessionId, all)
    await closed
    all.delete(closed)

    if (all.size === 0 && closing.get(sessionId) === all) {
      closing.delete(sessionId)
    }
  }

  function trim() {
    for (const session of idle.keys()) {
      if (open.size <= max) return

      close(session)
    }
  }

  return {
    /**
     * Closes it at any other point, on another Model, with other Compaction
     * Settings, under another System prompt, with other tools or MCP servers or
     * under another Permission mode, so `claude` never runs a session twice.
     * Another name for its Model keeps it.
     */
    claim(
      ref: SessionRef,
      {
        model,
        compactionSettings,
        systemPrompt,
        tools,
        mcpServers,
        permissionMode,
      }: Pick<
        ReplyRequest,
        | 'model'
        | 'compactionSettings'
        | 'systemPrompt'
        | 'tools'
        | 'mcpServers'
        | 'permissionMode'
      >
    ): Session | null {
      const wanted = resolveModel(model)

      for (const session of idle.keys()) {
        if (session.sessionId !== ref.sessionId) continue

        if (
          session.messageId === ref.messageId &&
          resolveModel(session.model) === wanted &&
          session.compactionSettings.auto === compactionSettings.auto &&
          session.compactionSettings.threshold ===
            compactionSettings.threshold &&
          session.systemPrompt === systemPrompt &&
          CLAUDE_TOOLS.every(key => session.tools[key] === tools[key]) &&
          isDeepStrictEqual(byId(session.mcpServers), byId(mcpServers)) &&
          session.permissionMode === permissionMode
        ) {
          wake(session)

          return session
        }

        close(session)
      }

      return null
    },

    add(session: Session) {
      open.add(session)
      trim()
    },

    release(session: Session) {
      if (!open.has(session)) return

      if (closeOnRelease.has(session)) {
        close(session)

        return
      }

      wake(session)
      idle.set(
        session,
        whenIdle(() => close(session))
      )
      trim()
    },

    /**
     * `claude` signs in to an MCP server in a process of its own, so one
     * started before may never use the sign-in. An idle one holding the server
     * closes now, and one writing a Reply once the Reply ends.
     */
    closeHolding: (serverId: string) => {
      for (const session of open) {
        if (!session.mcpServers.some(server => server.id === serverId)) continue

        if (idle.has(session)) close(session)
        else closeOnRelease.add(session)
      }
    },

    drop(session: Session) {
      close(session)
    },

    /** Drops one whose `claude` went silent, stopping it at once. */
    abort(session: Session) {
      close(session, 'abort')
    },

    async closed(sessionId: string) {
      await Promise.all(closing.get(sessionId) ?? new Set<Promise<void>>())
    },

    get size() {
      return open.size
    },
  }
}
