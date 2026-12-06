import type {McpServerConfig} from '@uz/contract/mcp-servers'

import fs from 'node:fs'
import path from 'node:path'

/** What `peek`, the read-only tool, returns. */
export const PEEK_WORD = 'KESTREL'

/** What `poke`, the tool that changes something, returns. */
export const POKE_WORD = 'PLOVER'

export const FAKE_MCP_SERVER_ID = 'fake-tools'

const SERVER = path.join(import.meta.dirname, 'server.ts')

/**
 * The fake server as a Tree passes it, run by the same runtime as the tests:
 * Electron's Node, under `bun run test`. It writes each call's tool name to
 * `callsFile`.
 */
export function fakeMcpServer(callsFile: string): McpServerConfig {
  return {
    id: FAKE_MCP_SERVER_ID,
    transport: {
      type: 'stdio',
      command: process.execPath,
      args: [SERVER, callsFile, PEEK_WORD, POKE_WORD],
      env: {ELECTRON_RUN_AS_NODE: '1'},
    },
  }
}

/** A local server whose program exits before it answers. */
export const EXITING_MCP_SERVER = {
  id: 'exits-at-once',
  transport: {
    type: 'stdio',
    command: process.execPath,
    args: ['-e', 'process.exit(1)'],
    env: {ELECTRON_RUN_AS_NODE: '1'},
  },
} as const satisfies McpServerConfig

/** The tools called so far, in order. */
export function callsIn(callsFile: string): string[] {
  if (!fs.existsSync(callsFile)) return []

  return fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean)
}
