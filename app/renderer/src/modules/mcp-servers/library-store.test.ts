import {expect, it} from 'vitest'

import {localEntry} from './fake-main'
import {applyMcpServersEvent, createMcpServersStore} from './library-store'

const failing = {
  type: 'MCP_SERVER_STATUS',
  provider: 'claude',
  serverId: 'files',
  status: 'failed',
  message: 'npx: command not found',
} as const

it('takes the statuses main sends with each change to the library in place of its own', () => {
  const store = createMcpServersStore()
  applyMcpServersEvent(store, failing)

  applyMcpServersEvent(store, {
    type: 'MCP_SERVERS_CHANGED',
    mcpServers: {entries: [localEntry({name: 'My files'})]},
    mcpServerStatus: [],
    missingPrograms: [],
  })

  expect(store.state.status).toEqual([])
})
