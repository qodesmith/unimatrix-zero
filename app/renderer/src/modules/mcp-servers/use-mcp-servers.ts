import type {McpServersState, McpServersStore} from './library-store'

import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

export const McpServersStoreContext = createContext<McpServersStore | null>(
  null
)

function useMcpServersState<T>(select: (state: McpServersState) => T) {
  const store = use(McpServersStoreContext)

  if (!store) throw new Error('MCP servers need <McpServersProvider> above')

  return useSelector(store, select)
}

export function useMcpServers() {
  return useMcpServersState(state => state.entries)
}

export function useMcpServerStatus() {
  return useMcpServersState(state => state.status)
}

/** The program a local server needs that this computer lacks, if any. */
export function useMissingProgram() {
  const missing = useMcpServersState(state => state.missingPrograms)

  return (serverId: string) =>
    missing.find(entry => entry.serverId === serverId)?.program ?? null
}

/**
 * A library entry's name for a server id, or the id for a server the library
 * doesn't hold, such as a vendor's connector.
 */
export function useMcpServerName() {
  const entries = useMcpServers()

  return (id: string) => entries.find(entry => entry.id === id)?.name ?? id
}
