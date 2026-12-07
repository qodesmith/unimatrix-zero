import type {Environment} from '#modules/login-shell/main'
import type {ServerFound} from './found'
import type {McpTransport} from '@uz/contract/mcp-servers'

import {z} from 'zod'

import {ValuesSchema, notSet, unusedKeys, wholeServer} from './found'

const FileSchema = z.looseObject({
  mcpServers: z.record(z.string(), z.unknown()).optional(),
})

const ServerSchema = z.looseObject({
  type: z.enum(['stdio', 'http', 'streamable-http', 'sse', 'ws']).optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: ValuesSchema.optional(),
  url: z.string().optional(),
  headers: ValuesSchema.optional(),
})

type Server = z.infer<typeof ServerSchema>

const USED = new Set(['type', 'command', 'args', 'env', 'url', 'headers'])

const WORDS = {
  headersHelper: 'The program that makes its headers (headersHelper)',
  oauth: 'Its sign-in settings (oauth)',
  timeout: 'Its time limit (timeout)',
  alwaysLoad: 'Loading its tools up front (alwaysLoad)',
}

const REFERENCE = /\$\{([^}]+)\}/gu

/**
 * Claude Code's own `${VAR}` and `${VAR:-default}`. A variable with no value
 * and no default stays as written.
 */
function expander(env: Environment) {
  const missing = new Set<string>()

  function expand(value: string) {
    return value.replaceAll(REFERENCE, (reference, inner: string) => {
      const at = inner.indexOf(':-')
      const name = at === -1 ? inner : inner.slice(0, at)
      const fallback = at === -1 ? undefined : inner.slice(at + 2)
      const found = env[name] ?? fallback

      if (found === undefined) missing.add(name)

      return found ?? reference
    })
  }

  function expandAll(values: Record<string, string> = {}) {
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, expand(value)])
    )
  }

  return {expand, expandAll, missing: () => [...missing].map(notSet)}
}

function transportOf(
  server: Server,
  {expand, expandAll}: ReturnType<typeof expander>
): McpTransport | null {
  const type = server.type ?? 'stdio'

  if (type === 'stdio') {
    if (server.command === undefined) return null

    return {
      type,
      command: expand(server.command),
      args: (server.args ?? []).map(expand),
      env: expandAll(server.env),
    }
  }

  if (server.url === undefined) return null

  return {
    type: type === 'sse' ? 'sse' : 'http',
    url: expand(server.url),
    headers: expandAll(server.headers),
  }
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- one server from the user's file, parsed below
export function serverFound(raw: unknown, env: Environment): ServerFound {
  const parsed = ServerSchema.safeParse(raw)

  if (!parsed.success) {
    return wholeServer('its settings aren’t ones the app can read')
  }

  const server = parsed.data

  if (server.type === 'ws') {
    return wholeServer('the app can’t use a WebSocket server (ws)')
  }

  const values = expander(env)
  const transport = transportOf(server, values)

  if (!transport) {
    return wholeServer(
      server.command === undefined && (server.type ?? 'stdio') === 'stdio'
        ? 'it names no program to run'
        : 'it has no address (url)'
    )
  }

  return {
    transport,
    dropped: [
      ...unusedKeys(Object.keys(server), USED, WORDS),
      ...values.missing(),
    ],
  }
}

function fileIn(text: string) {
  try {
    return FileSchema.safeParse(JSON.parse(text))
  } catch {
    return null
  }
}

/**
 * The top-level `mcpServers` of `.claude.json`: the user's own scope. Null
 * for a file that isn't in the form Claude Code writes.
 */
export function readClaudeCode(
  text: string,
  env: Environment
): [string, ServerFound][] | null {
  const file = fileIn(text)

  if (!file?.success) return null

  return Object.entries(file.data.mcpServers ?? {}).map(([name, raw]) => [
    name,
    serverFound(raw, env),
  ])
}
