import type {McpSignInDeps} from './mcp-sign-in'
import type {McpServerStatus} from '@anthropic-ai/claude-agent-sdk'
import type {McpCheckRequest} from '@uz/contract/host'

import {setTimeout as delay} from 'node:timers/promises'

import {POLL_MS, openWithServers} from './mcp-sign-in'

/** Only catches a server stuck pending: `claude` settles each on its own. */
export const MCP_CHECK_TIMEOUT_MS = 60_000

export type McpCheckDeps = Pick<McpSignInDeps, 'query' | 'env'> & {
  timeoutMs: number
  pollMs?: number
}

/**
 * Gives each server's status as it settles, from a `claude` started for the
 * read alone, which closes once none is pending or the time is up.
 */
export async function readMcpStatus(
  deps: McpCheckDeps,
  {servers, vendorProgram}: McpCheckRequest,
  settled: (servers: McpServerStatus[]) => void
) {
  const opened = openWithServers(deps, servers, vendorProgram)
  const pending = new Set(servers.map(server => server.id))
  const deadline = Date.now() + deps.timeoutMs

  try {
    for (;;) {
      const now = (await opened.running.mcpServerStatus()).filter(
        server => pending.has(server.name) && server.status !== 'pending'
      )

      for (const server of now) pending.delete(server.name)

      if (now.length > 0) settled(now)

      if (pending.size === 0 || Date.now() >= deadline) return

      await delay(deps.pollMs ?? POLL_MS)
    }
  } finally {
    await opened.close()
  }
}
