import type {
  McpDropped,
  McpImportSource,
  McpTransport,
} from '@uz/contract/mcp-servers'

export const SOURCE_NAMES: Record<McpImportSource, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
}

export const CLAUDE_ONLY =
  'Works with Claude only. A ChatGPT Tree can’t use it.'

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
