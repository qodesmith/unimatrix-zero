import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applyMcpServersEvent, createMcpServersStore} from '../library-store'
import {McpServersStoreContext} from '../use-mcp-servers'

export function McpServersProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createMcpServersStore)

  useEffect(
    () => bridge().subscribe(event => applyMcpServersEvent(store, event)),
    [store]
  )

  return (
    <McpServersStoreContext value={store}>{children}</McpServersStoreContext>
  )
}
