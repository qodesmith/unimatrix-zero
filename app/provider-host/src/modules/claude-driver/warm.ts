import type {WhenIdle} from '#modules/idle/main'
import type {ReplyRequest, SessionRef} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {PermissionMode} from '@uz/contract/permissions'
import type {CompactionSettings} from '@uz/contract/settings'
import type {SkillConfig} from '@uz/contract/skills'
import type {TreeTools} from '@uz/contract/tools'

import {TreeToolsSchema} from '@uz/contract/tools'
import {isDeepStrictEqual} from 'node:util'

export const IDLE_CLOSE_MS = 10 * 60 * 1000

export const MAX_WARM = 6

/** A flip of a switch `claude` doesn't read keeps a warm session. */
const CLAUDE_READS: Record<keyof TreeTools, boolean> = {
  webSearch: true,
  subagents: true,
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

function byName(skills: SkillConfig[]) {
  return Object.fromEntries(
    skills.map(({name, folder, namespace}) => [
      `${namespace ?? ''}:${name}`,
      folder,
    ])
  )
}

export interface WarmSession {
  readonly sessionId: string | null
  readonly messageId: string | null
  readonly model: string
  readonly compactionSettings: CompactionSettings
  readonly systemPrompt: string
  readonly tools: TreeTools
  readonly mcpServers: McpServerConfig[]
  readonly skills: SkillConfig[]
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

  async function end(session: Session, how: 'close' | 'abort' = 'close') {
    forget(session)
    const ending = how === 'abort' ? session.abort() : session.close()
    const closed = ending.catch(() => undefined)
    const {sessionId} = session

    if (sessionId !== null) void track(sessionId, closed)

    await closed
  }

  function close(session: Session, how: 'close' | 'abort' = 'close') {
    void end(session, how)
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

  async function closeWhere(holds: (session: Session) => boolean) {
    const closes: Promise<void>[] = []

    for (const session of open) {
      if (!holds(session)) continue

      if (idle.has(session)) closes.push(end(session))
      else closeOnRelease.add(session)
    }

    await Promise.all(closes)
  }

  function trim() {
    for (const session of idle.keys()) {
      if (open.size <= max) return

      close(session)
    }
  }

  return {
    /**
     * Closes it on any change compared below, so `claude` never runs a session
     * twice. Another name for its Model keeps it.
     */
    claim(
      ref: SessionRef,
      {
        model,
        compactionSettings,
        systemPrompt,
        tools,
        mcpServers,
        skills,
        permissionMode,
      }: Pick<
        ReplyRequest,
        | 'model'
        | 'compactionSettings'
        | 'systemPrompt'
        | 'tools'
        | 'mcpServers'
        | 'skills'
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
          isDeepStrictEqual(byName(session.skills), byName(skills)) &&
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
     * `claude` signs in to an MCP server in a process of its own, so a session
     * started before may never use the sign-in.
     */
    closeHolding: (serverId: string) => {
      void closeWhere(session =>
        session.mcpServers.some(server => server.id === serverId)
      )
    },

    /**
     * A `claude` started before a sign-in may still hold the old one. Resolves
     * once the idle ones have ended.
     */
    closeAll: async () => closeWhere(() => true),

    closeIdle: (sessionIds: string[]) => {
      for (const session of idle.keys()) {
        if (
          session.sessionId !== null &&
          sessionIds.includes(session.sessionId)
        ) {
          close(session)
        }
      }
    },

    drop(session: Session) {
      close(session)
    },

    abort(session: Session) {
      close(session, 'abort')
    },

    /** Any open session, one writing a Reply included. */
    any(): Session | undefined {
      return open.values().next().value
    },

    async closed(sessionId: string) {
      await Promise.all(closing.get(sessionId) ?? new Set<Promise<void>>())
    },

    get size() {
      return open.size
    },
  }
}
