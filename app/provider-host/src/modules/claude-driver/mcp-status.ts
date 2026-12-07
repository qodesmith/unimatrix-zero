import type {McpServerStatus, SDKMessage} from '@anthropic-ai/claude-agent-sdk'
import type {HostMcpServerStatus} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {createMcpChecks} from '#modules/mcp-checks/main'

export type Reported = Pick<McpServerStatus, 'name' | 'error'> & {
  status: string
}

type Listener = (status: HostMcpServerStatus) => void

const STATUSES = new Map<string, HostMcpServerStatus['status']>([
  ['pending', 'pending'],
  ['connected', 'connected'],
  ['needs-auth', 'needs-sign-in'],
  ['failed', 'failed'],
])

function statusOf({name, status, error}: Reported): HostMcpServerStatus[] {
  const shown = STATUSES.get(status)

  if (!shown) return []

  return [
    {
      type: 'MCP_SERVER_STATUS',
      serverId: name,
      status: shown,
      ...(shown === 'failed' && error ? {message: error} : {}),
    },
  ]
}

/**
 * Each listener hears the status of the Tree's own servers, never the
 * account's connectors that `claude` lists beside them.
 */
export function createMcpStatusFeed() {
  const listeners = new Set<Listener>()
  const checks = createMcpChecks()

  function tell(servers: Reported[], requested: McpServerConfig[]) {
    const ids = new Set(requested.map(server => server.id))

    for (const server of servers) {
      if (!ids.has(server.name)) continue

      for (const status of statusOf(server)) {
        for (const listener of listeners) listener(status)
      }
    }
  }

  /** Newer than every check running of these servers. */
  function report(servers: Reported[], requested: McpServerConfig[]) {
    for (const server of servers) checks.overtake(server.name)

    tell(servers, requested)
  }

  /** Reports for a check, dropping a server something newer has reported. */
  function check(requested: McpServerConfig[]) {
    const fresh = checks.start(requested.map(server => server.id))

    return (servers: Reported[]) => {
      tell(
        servers.filter(server => fresh(server.name)),
        requested
      )
    }
  }

  function on(listener: Listener) {
    listeners.add(listener)
  }

  function seen(message: SDKMessage, requested: McpServerConfig[]) {
    if (message.type === 'system' && message.subtype === 'init') {
      report(message.mcp_servers, requested)
    }
  }

  return {on, report, check, seen}
}

export type McpStatusFeed = ReturnType<typeof createMcpStatusFeed>
