import type {AppServer} from './app-server'
import type {McpStatuses} from './mcp-servers'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {codexTakes, mcpConfigOf} from './mcp-servers'

/** Only catches a server stuck starting: Codex settles each on its own. */
export const MCP_CHECK_TIMEOUT_MS = 60_000

interface McpCheckOptions {
  server: Pick<AppServer, 'request'>
  statuses: Pick<McpStatuses, 'expect' | 'listen'>
  servers: McpServerConfig[]
  timeoutMs: number
}

/**
 * Codex starts a thread's servers as the thread starts, so a thread kept out
 * of the user's history reads their status. It goes once none is pending.
 */
export async function checkMcpOn({
  server,
  statuses,
  servers,
  timeoutMs,
}: McpCheckOptions) {
  const taken = servers.filter(codexTakes)

  if (taken.length === 0) return

  const pending = new Set(taken.map(({id}) => id))
  const settled = Promise.withResolvers<void>()

  statuses.expect(taken)

  const stop = statuses.listen(({serverId, status}) => {
    if (status !== 'pending') pending.delete(serverId)

    if (pending.size === 0) settled.resolve()
  })

  const timer = setTimeout(settled.resolve, timeoutMs)
  let threadId: string | null = null

  try {
    const opened = await server.request('thread/start', {
      ephemeral: true,
      config: mcpConfigOf(taken),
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
