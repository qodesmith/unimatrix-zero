import type {AppEvent} from '@uz/contract/events'
import type {McpMissingProgram, McpServerEntry} from '@uz/contract/mcp-servers'
import type {McpServerStatus} from '@uz/contract/providers'

import {Store} from '@tanstack/react-store'

export interface McpServersState {
  entries: McpServerEntry[]
  /** The newest status of each server on each Provider. */
  status: McpServerStatus[]
  missingPrograms: McpMissingProgram[]
}

export type McpServersStore = Store<McpServersState>

export function createMcpServersStore(): McpServersStore {
  return new Store<McpServersState>({
    entries: [],
    status: [],
    missingPrograms: [],
  })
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
  if (event.type === 'SNAPSHOT' || event.type === 'MCP_SERVERS_CHANGED') {
    store.setState(() => ({
      entries: event.mcpServers.entries,
      status: event.mcpServerStatus,
      missingPrograms: event.missingPrograms,
    }))
  }

  if (event.type === 'MCP_SERVER_STATUS') {
    store.setState(state => ({
      ...state,
      status: withNewest(state.status, event),
    }))
  }
}
