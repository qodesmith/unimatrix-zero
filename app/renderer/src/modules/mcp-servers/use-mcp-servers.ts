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

export function useMissingProgram() {
  const missing = useMcpServersState(state => state.missingPrograms)

  return (serverId: string) =>
    missing.find(entry => entry.serverId === serverId)?.program ?? null
}

/** Falls back to the id: a vendor's connector isn't in the library. */
export function useMcpServerName() {
  const entries = useMcpServers()

  return (id: string) => entries.find(entry => entry.id === id)?.name ?? id
}
