import type {McpSignInDeps} from './mcp-sign-in'
import type {McpCheckRequest} from '@uz/contract/host'

import {setTimeout as delay} from 'node:timers/promises'

import {openWithServers} from './mcp-sign-in'

/** Only catches a server stuck pending: `claude` settles each on its own. */
export const MCP_CHECK_TIMEOUT_MS = 60_000

const POLL_MS = 500

export type McpCheckDeps = Pick<McpSignInDeps, 'query' | 'env'> & {
  timeoutMs: number
  pollMs?: number
}

/**
 * Each server's status from a `claude` started for the read alone, once none
 * is pending or the time is up.
 */
export async function readMcpStatus(
  deps: McpCheckDeps,
  {servers, vendorProgram}: McpCheckRequest
) {
  const opened = openWithServers(deps, servers, vendorProgram)
  const ids = new Set(servers.map(server => server.id))
  const deadline = Date.now() + deps.timeoutMs

  try {
    for (;;) {
      const listed = (await opened.running.mcpServerStatus()).filter(server =>
        ids.has(server.name)
      )

      const settled =
        listed.length === ids.size &&
        listed.every(server => server.status !== 'pending')

      if (settled || Date.now() >= deadline) return listed

      await delay(deps.pollMs ?? POLL_MS)
    }
  } finally {
    await opened.close()
  }
}
