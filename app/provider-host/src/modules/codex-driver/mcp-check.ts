import type {AppServer} from './app-server'
import type {McpStatuses} from './mcp-servers'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {codexTakes, createMcpStatuses, mcpConfigOf} from './mcp-servers'

/** Only catches a server stuck starting: Codex settles each on its own. */
export const MCP_CHECK_TIMEOUT_MS = 60_000

const STOPPED = 'ChatGPT stopped before it could check this server.'

interface McpCheckOptions {
  server: Pick<AppServer, 'request' | 'exited'>
  statuses: Pick<McpStatuses, 'expect' | 'listen'>
  /** Each one Codex takes. */
  servers: McpServerConfig[]
  timeoutMs: number
}

/**
 * Codex starts a thread's servers as the thread starts, so a thread kept out
 * of the user's history reads their status. It goes once none is pending.
 */
async function checkMcpOn({
  server,
  statuses,
  servers,
  timeoutMs,
}: McpCheckOptions) {
  const pending = new Set(servers.map(({id}) => id))
  const settled = Promise.withResolvers<void>()

  statuses.expect(servers)

  const stop = statuses.listen(({serverId, status}) => {
    if (status !== 'pending') pending.delete(serverId)

    if (pending.size === 0) settled.resolve()
  })

  const timer = setTimeout(settled.resolve, timeoutMs)

  // An exit can reject this before anything awaits it; without the catch that's an unhandled rejection.
  settled.promise.catch(() => undefined)
  void server.exited.then(() => settled.reject(new Error(STOPPED)))
  let threadId: string | null = null

  try {
    const opened = await server.request('thread/start', {
      ephemeral: true,
      config: mcpConfigOf(servers),
    })

    threadId = opened.thread.id
    await settled.promise
  } finally {
    clearTimeout(timer)
    stop()

    if (threadId !== null) {
      await server
        .request('thread/unsubscribe', {threadId})
        .catch(() => undefined)
    }
  }
}

interface McpCheckDeps {
  /** Starts an app-server whose servers' statuses go to `statuses` alone. */
  open: (
    statuses: McpStatuses
  ) => Promise<Pick<AppServer, 'request' | 'close' | 'exited'>>
  statuses: Pick<McpStatuses, 'check'>
  timeoutMs: number
}

/**
 * On an app-server of its own, like a sign-in, so its `pending` never hides
 * a status already shown. Each server left unsettled when Codex stops is
 * reported failed.
 */
export async function checkMcpServers(
  {open, statuses, timeoutMs}: McpCheckDeps,
  servers: McpServerConfig[]
) {
  const taken = servers.filter(codexTakes)

  if (taken.length === 0) return

  const tell = statuses.check(taken)
  const unsettled = new Set(taken.map(({id}) => id))
  const own = createMcpStatuses()

  own.listen(status => {
    if (status.status === 'pending') return

    unsettled.delete(status.serverId)
    tell(status)
  })

  try {
    const server = await open(own)

    try {
      await checkMcpOn({server, statuses: own, servers: taken, timeoutMs})
    } finally {
      await server.close()
    }
  } catch {
    for (const serverId of unsettled) {
      tell({
        type: 'MCP_SERVER_STATUS',
        serverId,
        status: 'failed',
        message: STOPPED,
      })
    }
  }
}
