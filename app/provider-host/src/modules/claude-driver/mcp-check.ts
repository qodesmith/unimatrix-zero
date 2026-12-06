import type {McpSignInDeps} from './mcp-sign-in'
import type {Reported} from './mcp-status'
import type {McpServerStatus} from '@anthropic-ai/claude-agent-sdk'
import type {McpCheckRequest} from '@uz/contract/host'

import {setTimeout as delay} from 'node:timers/promises'

import {POLL_MS, openWithServers} from './mcp-sign-in'

/** Only catches a server stuck pending: `claude` settles each on its own. */
export const MCP_CHECK_TIMEOUT_MS = 60_000

const STOPPED = 'Claude stopped before it could check this server.'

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
      const newlySettled = (await opened.running.mcpServerStatus()).filter(
        server => pending.has(server.name) && server.status !== 'pending'
      )

      for (const server of newlySettled) pending.delete(server.name)

      if (newlySettled.length > 0) settled(newlySettled)

      if (pending.size === 0 || Date.now() >= deadline) return

      await delay(deps.pollMs ?? POLL_MS)
    }
  } finally {
    await opened.close()
  }
}

/**
 * Reports each server as it settles, and each one left unsettled as failed
 * when `claude` stops.
 */
export async function checkMcpServers(
  deps: McpCheckDeps,
  request: McpCheckRequest,
  report: (servers: Reported[]) => void
) {
  const unsettled = new Set(request.servers.map(server => server.id))

  try {
    await readMcpStatus(deps, request, settled => {
      for (const server of settled) unsettled.delete(server.name)

      report(settled)
    })
  } catch {
    report(
      [...unsettled].map(name => ({name, status: 'failed', error: STOPPED}))
    )
  }
}
