import type {AppServer} from './app-server'
import type {Notification} from './wire'
import type {HostMcpServerStatus} from '@uz/contract/host'
import type {McpServerConfig, McpTransport} from '@uz/contract/mcp-servers'

import {createMcpChecks} from '#modules/mcp-checks/main'

/** `writes` asks before every tool its server doesn't mark read-only. */
const APPROVAL = {default_tools_approval_mode: 'writes'} as const

function serverConfigOf(transport: McpTransport) {
  if (transport.type === 'stdio') {
    const {command, args, env} = transport

    return {command, args, env, ...APPROVAL}
  }

  if (transport.type === 'http') {
    return {url: transport.url, http_headers: transport.headers, ...APPROVAL}
  }

  // Codex takes no SSE server.
  return null
}

export function codexTakes({transport}: McpServerConfig) {
  return serverConfigOf(transport) !== null
}

// One dotted key per server: a whole `mcp_servers` table would replace the
// one in `config.toml` rather than add to it.
export function mcpConfigOf(servers: McpServerConfig[]) {
  return Object.fromEntries(
    servers.flatMap(({id, transport}) => {
      const config = serverConfigOf(transport)

      return config ? [[`mcp_servers.${id}`, config] as const] : []
    })
  )
}

type StartupStatus = Extract<
  Notification,
  {method: 'mcpServer/startupStatus/updated'}
>['params']

const NOT_STARTED = 'ChatGPT couldn’t start this server.'

const TERMINAL_COMMAND = /`codex\b[^`]*`/u

/** Codex can chain the same cause twice: `…: closed: init: closed: init`. */
function withoutRepeats(sentence: string) {
  const parts = sentence.split(': ')

  for (let at = 0; at < parts.length; at++) {
    for (let size = 1; at + size * 2 <= parts.length; size++) {
      const once = parts.slice(at, at + size).join(': ')

      if (once === parts.slice(at + size, at + size * 2).join(': ')) {
        parts.splice(at + size, size)
        size = 0
      }
    }
  }

  return parts.join(': ')
}

function failureMessage(error: string | null) {
  const kept = (error ?? '')
    .split(/(?<=\.)\s+/u)
    .filter(sentence => sentence.trim() !== '')
    .filter(sentence => !TERMINAL_COMMAND.test(sentence))
    .map(withoutRepeats)
    .join(' ')

  return kept === '' ? NOT_STARTED : kept
}

// Codex says only that a server failed, telling the user to run a sign-in
// command, so ask it whether the server wants one.
async function needsSignIn(
  server: Pick<AppServer, 'request'>,
  {threadId, name, failureReason}: StartupStatus
) {
  if (failureReason === 'reauthenticationRequired') return true

  if (threadId === null) return false

  const listed = await server
    .request('mcpServerStatus/list', {
      threadId,
      serverName: name,
      detail: 'toolsAndAuthOnly',
    })
    .catch(() => null)

  const runtime = listed?.data.find(each => each.name === name)?.runtimeStatus

  return runtime === 'authenticationRequired'
}

async function failedStatus(
  server: Pick<AppServer, 'request'>,
  params: StartupStatus
): Promise<HostMcpServerStatus> {
  const serverId = params.name

  if (await needsSignIn(server, params)) {
    return {type: 'MCP_SERVER_STATUS', serverId, status: 'needs-sign-in'}
  }

  return {
    type: 'MCP_SERVER_STATUS',
    serverId,
    status: 'failed',
    message: failureMessage(params.error),
  }
}

type Listener = (status: HostMcpServerStatus) => void

export type McpStatuses = ReturnType<typeof createMcpStatuses>

/** Reports only the servers a Tree passed, never Codex's own (`codex_apps`). */
export function createMcpStatuses() {
  const listeners = new Set<Listener>()
  const known = new Set<string>()
  const latest = new Map<string, number>()
  const checks = createMcpChecks()
  let counted = 0

  function tell(status: HostMcpServerStatus) {
    for (const listener of listeners) listener(status)
  }

  /** Newer than every check running of the server. */
  function report(status: HostMcpServerStatus) {
    checks.overtake(status.serverId)
    tell(status)
  }

  async function seen(
    server: Pick<AppServer, 'request'>,
    notification: Notification
  ) {
    if (notification.method !== 'mcpServer/startupStatus/updated') return

    const {params} = notification
    const serverId = params.name

    if (!known.has(serverId)) return

    const at = ++counted
    latest.set(serverId, at)

    if (params.status === 'starting') {
      report({type: 'MCP_SERVER_STATUS', serverId, status: 'pending'})
    }

    if (params.status === 'ready') {
      report({type: 'MCP_SERVER_STATUS', serverId, status: 'connected'})
    }

    if (params.status !== 'failed') return

    const status = await failedStatus(server, params)

    if (latest.get(serverId) === at) report(status)
  }

  return {
    listen(listener: Listener) {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },

    expect(servers: McpServerConfig[]) {
      for (const {id} of servers) known.add(id)
    },

    /** Reports for a check, dropping a server something newer has reported. */
    check(servers: McpServerConfig[]) {
      const fresh = checks.start(servers.map(({id}) => id))

      return (status: HostMcpServerStatus) => {
        if (fresh(status.serverId)) tell(status)
      }
    },

    watch(server: Pick<AppServer, 'request' | 'listen'>) {
      return server.listen(notification => {
        void seen(server, notification)
      })
    },
  }
}
