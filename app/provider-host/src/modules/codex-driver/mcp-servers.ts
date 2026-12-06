import type {AppServer} from './app-server'
import type {Notification} from './wire'
import type {HostMcpServerStatus} from '@uz/contract/host'
import type {McpServerConfig, McpTransport} from '@uz/contract/mcp-servers'

/**
 * Under Supervised, `writes` asks before every tool its server doesn't mark
 * read-only, as the approval card needs.
 */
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

/**
 * One dotted key per server: a whole `mcp_servers` table would replace the
 * one in `config.toml` rather than add to it.
 */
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

/** Codex's advice to run a command in a terminal, which the app never shows. */
const TERMINAL_COMMAND = /`codex\b[^`]*`/u

function failureMessage(error: string | null) {
  const kept = (error ?? '')
    .split(/(?<=\.)\s+/u)
    .filter(sentence => sentence.trim() !== '')
    .filter(sentence => !TERMINAL_COMMAND.test(sentence))
    .join(' ')

  return kept === '' ? NOT_STARTED : kept
}

/**
 * Codex says only that a server failed, telling the user to run a sign-in
 * command, so ask it whether the server wants one.
 */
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
  let counted = 0

  function report(status: HostMcpServerStatus) {
    for (const listener of listeners) listener(status)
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

    // A later status, such as a reconnect after a sign-in, wins.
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

    watch(server: Pick<AppServer, 'request' | 'listen'>) {
      return server.listen(notification => {
        void seen(server, notification)
      })
    },
  }
}
