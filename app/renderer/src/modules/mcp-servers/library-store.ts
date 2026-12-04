import type {AppEvent} from '@uz/contract/events'
import type {McpServerEntry, McpTransport} from '@uz/contract/mcp-servers'
import type {McpServerStatus} from '@uz/contract/providers'

import {Store} from '@tanstack/react-store'

export interface McpServersState {
  entries: McpServerEntry[]
  /** The newest status of each server on each Provider. */
  status: McpServerStatus[]
}

export type McpServersStore = Store<McpServersState>

export function createMcpServersStore(): McpServersStore {
  return new Store<McpServersState>({entries: [], status: []})
}

function withNewest(status: McpServerStatus[], next: McpServerStatus) {
  return [
    ...status.filter(
      known =>
        known.provider !== next.provider || known.serverId !== next.serverId
    ),
    next,
  ]
}

function sameValues(a: Record<string, string>, b: Record<string, string>) {
  const keys = Object.keys(a)

  return (
    keys.length === Object.keys(b).length &&
    keys.every(key => a[key] === b[key])
  )
}

function sameTransport(a: McpTransport, b: McpTransport) {
  if (a.type === 'stdio' || b.type === 'stdio') {
    return (
      a.type === 'stdio' &&
      b.type === 'stdio' &&
      a.command === b.command &&
      a.args.length === b.args.length &&
      a.args.every((arg, index) => arg === b.args[index]) &&
      sameValues(a.env, b.env)
    )
  }

  return (
    a.type === b.type && a.url === b.url && sameValues(a.headers, b.headers)
  )
}

function sameSettings(
  before: McpServerEntry[],
  after: McpServerEntry[],
  serverId: string
) {
  const was = before.find(entry => entry.id === serverId)
  const now = after.find(entry => entry.id === serverId)

  return Boolean(was && now && sameTransport(was.transport, now.transport))
}

export function applyMcpServersEvent(store: McpServersStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT') {
    store.setState(() => ({
      entries: event.mcpServers.entries,
      status: event.mcpServerStatus,
    }))
  }

  if (event.type === 'MCP_SERVERS_CHANGED') {
    const {entries} = event.mcpServers

    // A new entry can take a deleted one's id, and an edit can change what the status was about.
    store.setState(state => ({
      entries,
      status: state.status.filter(known =>
        sameSettings(state.entries, entries, known.serverId)
      ),
    }))
  }

  if (event.type === 'MCP_SERVER_STATUS') {
    store.setState(state => ({
      ...state,
      status: withNewest(state.status, event),
    }))
  }
}
