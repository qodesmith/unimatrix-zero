import type {createMcpSignIns} from './mcp-sign-ins'
import type {HostMessage} from '@uz/contract/host'
import type {McpServerStatus, ProviderId} from '@uz/contract/providers'

const MCP_MESSAGE_TYPES = [
  'MCP_SERVER_STATUS',
  'MCP_SIGN_IN_PAGE',
  'MCP_SIGN_IN_FINISHED',
] as const satisfies readonly HostMessage['type'][]

type McpMessage = Extract<
  HostMessage,
  {type: (typeof MCP_MESSAGE_TYPES)[number]}
>

const MCP_MESSAGES = new Set<HostMessage['type']>(MCP_MESSAGE_TYPES)

export function isMcpMessage(message: HostMessage): message is McpMessage {
  return MCP_MESSAGES.has(message.type)
}

interface McpRoute {
  provider: ProviderId
  mcpSignIns: ReturnType<typeof createMcpSignIns>
  onMcpServerStatus: (status: McpServerStatus) => void
}

export function routeMcpMessage(
  message: McpMessage,
  {provider, mcpSignIns, onMcpServerStatus}: McpRoute
) {
  switch (message.type) {
    case 'MCP_SERVER_STATUS':
      onMcpServerStatus({...message, provider})
      break
    case 'MCP_SIGN_IN_PAGE':
      mcpSignIns.pageOpened(message.requestId, message.url)
      break
    case 'MCP_SIGN_IN_FINISHED':
      mcpSignIns.finished(message)
      break
    default:
      throw new Error('Unknown MCP message.')
  }
}
