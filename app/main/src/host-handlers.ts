import type {AdminAsks} from '#modules/admin-asks/main'
import type {Connections} from '#modules/connections/main'
import type {Diagnostics} from '#modules/diagnostics/main'
import type {Mcp} from '#modules/mcp-servers/main'
import type {createProviderHosts} from '#modules/provider-hosts/main'
import type {Turns} from '#modules/turns/main'
import type {ProviderId} from '@uz/contract/providers'

type HostHandlers = Omit<
  Parameters<typeof createProviderHosts>[0],
  'spawn' | 'loginPath'
>

interface HostHandlersDeps {
  turns: Turns
  connections: Connections
  adminAsks: Pick<AdminAsks, 'commandEnded'>
  mcp: Pick<Mcp, 'statusChanged'>
  diagnostics: Pick<Diagnostics, 'hostCrashed'>
  onSessionStore: HostHandlers['onSessionStore']
  onReady: (provider: ProviderId) => void
}

/** `deps` is read per message: turns and connections are made after the hosts. */
export function hostHandlers(deps: () => HostHandlersDeps): HostHandlers {
  return {
    onReplyEvent: (provider, event) => {
      if (event.type === 'TOOL_RESULT') {
        deps().adminAsks.commandEnded(event.replyId, event.toolCallId)
      }

      deps().turns.hostEvent(provider, event)
    },
    onPromptRecorded: (provider, recorded) =>
      deps().turns.hostPromptRecorded(provider, recorded),
    onPromptDropped: (provider, dropped) =>
      deps().turns.hostPromptDropped(provider, dropped),
    onSessionCut: (provider, cut) => deps().turns.hostSessionCut(provider, cut),
    onReplyRecorded: (provider, recorded) =>
      deps().turns.hostRecorded(provider, recorded),
    onSessionStore: (provider, request) =>
      deps().onSessionStore(provider, request),
    onSignInUpdate: (provider, update) =>
      deps().connections.applySignInUpdate(provider, update),
    onModels: (provider, models) =>
      deps().connections.applyModels(provider, models),
    onSandbox: (...probed) => deps().connections.applySandbox(...probed),
    onUsage: (provider, report) =>
      deps().connections.applyUsage(provider, report),
    onCapabilities: (provider, capabilities) =>
      deps().connections.applyCapabilities(provider, capabilities),
    onStatus: (provider, status) => {
      deps().connections.applyHostStatus(provider, status)

      if (status === 'ready') deps().onReady(provider)
    },
    onMcpServerStatus: status => deps().mcp.statusChanged(status),
    onCrash: (provider, code) => {
      deps().diagnostics.hostCrashed(provider, code)
      deps().turns.hostCrashed(provider)
      deps().connections.hostCrashed(provider)
    },
  }
}
