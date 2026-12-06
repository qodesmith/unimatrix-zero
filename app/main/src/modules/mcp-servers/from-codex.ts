import type {Environment} from '#modules/login-shell/main'
import type {ServerFound} from './found'
import type {McpTransport} from '@uz/contract/mcp-servers'

import {parse as parseToml} from 'smol-toml'
import {z} from 'zod'

import {ValuesSchema, notSet, unusedKeys, wholeServer} from './found'

const FileSchema = z.looseObject({
  mcp_servers: z.record(z.string(), z.unknown()).optional(),
})

const EnvVarSchema = z.union([
  z.string().transform(name => ({name, source: 'local'})),
  z.looseObject({name: z.string(), source: z.string().default('local')}),
])

const ServerSchema = z.looseObject({
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: ValuesSchema.optional(),
  env_vars: z.array(EnvVarSchema).optional(),
  url: z.string().optional(),
  http_headers: ValuesSchema.optional(),
  /** Each header's value is in the variable it names. */
  env_http_headers: ValuesSchema.optional(),
  bearer_token_env_var: z.string().optional(),
  enabled: z.boolean().optional(),
})

type Server = z.infer<typeof ServerSchema>

const USED = new Set([
  'command',
  'args',
  'env',
  'env_vars',
  'url',
  'http_headers',
  'env_http_headers',
  'bearer_token_env_var',
  'enabled',
])

const WORDS = {
  cwd: 'The folder it starts in (cwd)',
  http_headers_helper:
    'The program that makes its headers (http_headers_helper)',
  auth: 'Its sign-in settings (auth)',
  oauth: 'Its sign-in settings (oauth)',
  oauth_resource: 'Its sign-in settings (oauth_resource)',
  scopes: 'Its sign-in settings (scopes)',
  startup_timeout_sec: 'Its time limit (startup_timeout_sec)',
  startup_timeout_ms: 'Its time limit (startup_timeout_ms)',
  tool_timeout_sec: 'Its time limit (tool_timeout_sec)',
  required: 'Stopping Codex when it can’t start (required)',
  startup_readiness: 'Waiting for it to be ready (startup_readiness)',
  enabled_tools: 'Its list of tools to use (enabled_tools)',
  disabled_tools: 'Its list of tools to leave out (disabled_tools)',
  default_tools_approval_mode:
    'When it asks before a tool runs (default_tools_approval_mode)',
  tools: 'Its settings for each tool (tools)',
}

/** Codex names variables rather than writing `${VAR}`. */
function variables(env: Environment) {
  const dropped: string[] = []

  return {
    dropped,

    value: (name: string, source = 'local') => {
      if (source === 'remote') {
        dropped.push(`The value of ${name}, which comes from another computer`)

        return undefined
      }

      const value = env[name]

      if (value === undefined) dropped.push(notSet(name))

      return value
    },
  }
}

function withValue(
  values: Record<string, string>,
  key: string,
  value: string | undefined
) {
  if (value !== undefined) values[key] = value
}

function transportOf(
  server: Server,
  found: ReturnType<typeof variables>
): McpTransport | null {
  if (server.command !== undefined) {
    const env = {...server.env}

    for (const {name, source} of server.env_vars ?? []) {
      withValue(env, name, found.value(name, source))
    }

    return {
      type: 'stdio',
      command: server.command,
      args: server.args ?? [],
      env,
    }
  }

  if (server.url === undefined) return null

  const headers = {...server.http_headers}

  for (const [header, name] of Object.entries(server.env_http_headers ?? {})) {
    withValue(headers, header, found.value(name))
  }

  if (server.bearer_token_env_var !== undefined) {
    const token = found.value(server.bearer_token_env_var)

    withValue(headers, 'Authorization', token && `Bearer ${token}`)
  }

  return {type: 'http', url: server.url, headers}
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- one server from the user's file, parsed below
function serverFound(raw: unknown, env: Environment): ServerFound {
  const parsed = ServerSchema.safeParse(raw)

  if (!parsed.success) {
    return wholeServer('its settings aren’t ones the app can read')
  }

  const server = parsed.data

  if (server.enabled === false) return wholeServer('it’s turned off in Codex')

  const found = variables(env)
  const transport = transportOf(server, found)

  if (!transport) {
    return wholeServer('it names no program to run and no address')
  }

  return {
    transport,
    dropped: [
      ...unusedKeys(Object.keys(server), USED, WORDS),
      ...found.dropped,
    ],
  }
}

function fileIn(text: string) {
  try {
    return FileSchema.safeParse(parseToml(text))
  } catch {
    return null
  }
}

/**
 * `[mcp_servers.<name>]` of Codex's `config.toml`. Null for a file that isn't
 * in the form Codex writes.
 */
export function readCodex(
  text: string,
  env: Environment
): [string, ServerFound][] | null {
  const file = fileIn(text)

  if (!file?.success) return null

  return Object.entries(file.data.mcp_servers ?? {}).map(([name, raw]) => [
    name,
    serverFound(raw, env),
  ])
}
