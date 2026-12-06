import type {KnownCapabilities} from '#modules/connections/main'
import type {
  McpDropped,
  McpImportSource,
  McpTransport,
} from '@uz/contract/mcp-servers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

export const SOURCE_NAMES: Record<McpImportSource, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
}

const names = new Intl.ListFormat('en-US', {type: 'conjunction'})

function named(known: KnownCapabilities[]) {
  return names.format(known.map(({provider}) => PROVIDER_NAMES[provider]))
}

/** Null when every Provider known so far can use an SSE server. */
export function sseNote(known: KnownCapabilities[]) {
  const can = known.filter(({capabilities}) => capabilities.sseMcp)
  const cannot = known.filter(({capabilities}) => !capabilities.sseMcp)

  if (cannot.length === 0) return null

  const cannotUse = `${named(cannot)} can’t use it.`

  return can.length === 0
    ? cannotUse
    : `Works with ${named(can)} only. ${cannotUse}`
}

function shown(arg: string) {
  return /\s/u.test(arg) || arg === '' ? JSON.stringify(arg) : arg
}

/** The command line a local server runs, or a web server's address. */
export function whatItRuns(transport: McpTransport) {
  return transport.type === 'stdio'
    ? [transport.command, ...transport.args].map(shown).join(' ')
    : transport.url
}

export function droppedText(dropped: McpDropped[]) {
  return dropped
    .map(({server, what}) => `Left out of “${server}”: ${what}.`)
    .join(' ')
}
