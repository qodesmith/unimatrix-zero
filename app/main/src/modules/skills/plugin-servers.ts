import type {Environment} from '#modules/login-shell/main'
import type {ServerFound} from '#modules/mcp-servers/main'
import type {McpServerDraft} from '@uz/contract/mcp-servers'

import {claudeCodeServer, wholeServer} from '#modules/mcp-servers/main'
import {
  MCP_SERVER_NAME_MAX_LENGTH,
  McpServerDraftSchema,
} from '@uz/contract/mcp-servers'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

const MapSchema = z.record(z.string(), z.unknown())

const WrappedSchema = z.looseObject({mcpServers: MapSchema})

type RawServers = Map<string, unknown>

interface Collected {
  raw: RawServers
  dropped: string[]
}

const NEEDS_ONLY_CLAUDE_CODE: [RegExp, string][] = [
  [
    /\$\{CLAUDE_PLUGIN_DATA\}/u,
    'it needs a data folder that only Claude Code makes (CLAUDE_PLUGIN_DATA)',
  ],
  [
    /\$\{user_config\./u,
    'it needs values you’d give Claude Code when installing the Plugin (user_config)',
  ],
]

/** `{"mcpServers": {...}}` or a bare `{name: {...}}` map. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the Plugin's own JSON, parsed here
function serversOf(value: unknown): RawServers | null {
  const wrapped = WrappedSchema.safeParse(value)

  const servers = wrapped.success
    ? wrapped.data.mcpServers
    : MapSchema.safeParse(value).data

  return servers ? new Map(Object.entries(servers)) : null
}

function serversInFile(file: string) {
  try {
    return serversOf(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

function addAll(into: RawServers, servers: RawServers) {
  for (const [name, server] of servers) into.set(name, server)
}

function fromPath(folder: string, reference: string, into: Collected) {
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(reference)) {
    into.dropped.push(
      `${reference}: The app can’t read MCP settings from a web address`
    )

    return
  }

  if (/\.(?:mcpb|dxt)$/iu.test(reference)) {
    into.dropped.push(
      `${reference}: The app can’t use a packed MCP server (.mcpb or .dxt)`
    )

    return
  }

  const servers = serversInFile(path.resolve(folder, reference))

  if (servers) addAll(into.raw, servers)
  else into.dropped.push(`${reference}: That file can’t be read`)
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the manifest's `mcpServers`, any of its forms
function fromManifest(folder: string, value: unknown, into: Collected) {
  const items = Array.isArray(value) ? value : [value]

  for (const item of items) {
    const reference = z.string().safeParse(item)

    if (reference.success) {
      fromPath(folder, reference.data, into)
      continue
    }

    const servers = serversOf(item)

    if (servers) addAll(into.raw, servers)
    else into.dropped.push('Part of its MCP settings, which can’t be read')
  }
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- one server from the Plugin's JSON
function serverIn(raw: unknown, env: Environment): ServerFound {
  const text = JSON.stringify(raw)
  const needs = NEEDS_ONLY_CLAUDE_CODE.find(([mark]) => mark.test(text))

  return needs ? wholeServer(needs[1]) : claudeCodeServer(raw, env)
}

function draftOf(name: string, found: ServerFound) {
  if (!found.transport) return {draft: null, dropped: found.dropped}

  const draft = McpServerDraftSchema.safeParse({
    name: name.slice(0, MCP_SERVER_NAME_MAX_LENGTH),
    transport: found.transport,
  })

  return draft.success
    ? {draft: draft.data, dropped: found.dropped}
    : {
        draft: null,
        dropped: wholeServer('its settings aren’t ones the app can use')
          .dropped,
      }
}

/**
 * `.mcp.json`, then the manifest's `mcpServers`: a later name replaces an
 * earlier one. `${CLAUDE_PLUGIN_ROOT}` and `${PLUGIN_ROOT}` are the folder.
 */
export function pluginServers(
  folder: string,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the manifest's `mcpServers`, any of its forms
  manifestServers: unknown,
  env: Environment
) {
  const collected: Collected = {raw: new Map(), dropped: []}
  const own = serversInFile(path.join(folder, '.mcp.json'))

  if (own) addAll(collected.raw, own)

  if (manifestServers !== undefined) {
    fromManifest(folder, manifestServers, collected)
  }

  const values = {...env, CLAUDE_PLUGIN_ROOT: folder, PLUGIN_ROOT: folder}
  const servers: McpServerDraft[] = []
  const dropped: string[] = []

  for (const [name, raw] of collected.raw) {
    const read = draftOf(name, serverIn(raw, values))

    dropped.push(...read.dropped.map(what => `${name}: ${what}`))

    if (read.draft) servers.push(read.draft)
  }

  return {servers, dropped: [...dropped, ...collected.dropped]}
}
