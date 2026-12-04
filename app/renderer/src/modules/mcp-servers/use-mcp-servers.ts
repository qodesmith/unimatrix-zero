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
