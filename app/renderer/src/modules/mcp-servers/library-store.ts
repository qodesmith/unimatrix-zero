import type {AppEvent} from '@uz/contract/events'
import type {McpServerEntry} from '@uz/contract/mcp-servers'

import {Store} from '@tanstack/react-store'

export type McpServerStatus = Extract<AppEvent, {type: 'MCP_SERVER_STATUS'}>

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

export function applyMcpServersEvent(store: McpServersStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT') {
    store.setState(() => ({
      entries: event.mcpServers.entries,
      status: event.mcpServerStatus,
    }))
  }

  if (event.type === 'MCP_SERVERS_CHANGED') {
    const {entries} = event.mcpServers
    const ids = new Set(entries.map(entry => entry.id))

    // A new entry can take a deleted one's id.
    store.setState(state => ({
      entries,
      status: state.status.filter(known => ids.has(known.serverId)),
    }))
  }

  if (event.type === 'MCP_SERVER_STATUS') {
    store.setState(state => ({
      ...state,
      status: withNewest(state.status, event),
    }))
  }
}
