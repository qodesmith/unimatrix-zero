import type {Environment} from '#modules/login-shell/main'
import type {ServerFound} from './found'
import type {
  McpDropped,
  McpImportResult,
  McpImportSource,
  McpServerDraft,
} from '@uz/contract/mcp-servers'

import {
  MCP_SERVER_NAME_MAX_LENGTH,
  McpServerDraftSchema,
} from '@uz/contract/mcp-servers'
import fs from 'node:fs/promises'
import path from 'node:path'

import {wholeServer} from './found'
import {readClaudeCode} from './from-claude-code'
import {readCodex} from './from-codex'

export interface ImportPlace {
  home: string
  /** The login shell's, which also says where each vendor keeps its file. */
  env: Environment
}

interface Source {
  vendor: string
  file: (place: ImportPlace) => string
  read: (text: string, env: Environment) => [string, ServerFound][] | null
}

/** The user scope only: a project's own servers stay with the project. */
const SOURCES: Record<McpImportSource, Source> = {
  'claude-code': {
    vendor: 'Claude Code',
    file: ({home, env}) =>
      path.join(env.CLAUDE_CONFIG_DIR ?? home, '.claude.json'),
    read: readClaudeCode,
  },
  codex: {
    vendor: 'Codex',
    file: ({home, env}) =>
      path.join(env.CODEX_HOME ?? path.join(home, '.codex'), 'config.toml'),
    read: readCodex,
  },
}

async function readText(file: string, vendor: string) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }

    throw new Error(`Your ${vendor} settings in ${file} can’t be opened.`, {
      cause: error,
    })
  }
}

function serversIn(
  {vendor, read}: Source,
  file: string,
  text: string,
  env: Environment
) {
  const found = read(text, env)

  if (!found) {
    throw new Error(
      `Your ${vendor} settings in ${file} can’t be read: the file isn’t in the form ${vendor} writes.`
    )
  }

  return found
}

/** Reads the user's own setup and saves nothing; values are copied as text. */
export async function importMcpServers(
  from: McpImportSource,
  place: ImportPlace
): Promise<McpImportResult> {
  const source = SOURCES[from]
  const file = source.file(place)
  const text = await readText(file, source.vendor)

  if (text === null) return {servers: [], dropped: [], file: null}

  const servers: McpServerDraft[] = []
  const dropped: McpDropped[] = []

  for (const [server, found] of serversIn(source, file, text, place.env)) {
    const draft = found.transport
      ? McpServerDraftSchema.safeParse({
          name: server.slice(0, MCP_SERVER_NAME_MAX_LENGTH),
          transport: found.transport,
        })
      : null

    const what =
      draft?.success === false
        ? wholeServer('its settings aren’t ones the app can use').dropped
        : found.dropped

    dropped.push(...what.map(words => ({server, what: words})))

    if (draft?.success) servers.push(draft.data)
  }

  return {servers, dropped, file}
}
