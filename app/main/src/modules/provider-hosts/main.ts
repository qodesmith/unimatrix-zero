import type {HostEvent, HostState} from './host-lifecycle/machine'
import type {HostProcess} from './host-process'
import type {
  HostCommand,
  HostMessage,
  McpSignInRequest,
  OneShotFinished,
  OneShotRequest,
  PromptDropped,
  PromptRecorded,
  ReplyRecorded,
  SandboxProbed,
  SessionCutReport,
  SessionStoreRequest,
  SessionStoreValue,
  SignInRequest,
  SignOutFinished,
} from '@uz/contract/host'
import type {
  Capabilities,
  McpServerStatus,
  Model,
  ProviderId,
  ProviderStatus,
  SignInUpdate,
} from '@uz/contract/providers'
import type {ReplyEvent} from '@uz/contract/turns'

import {HostMessageSchema} from '@uz/contract/host'
import {PROVIDER_NAMES} from '@uz/contract/providers'
import {randomUUID} from 'node:crypto'

import {childOf, hostTransition, startingHost} from './host-lifecycle/machine'
import {createMcpSignIns} from './mcp-sign-ins'

export type {HostProcess} from './host-process'

export {RESTART_DELAYS_MS} from './host-lifecycle/machine'

export const STABLE_AFTER_MS = 60_000

export const ONE_SHOT_TIMEOUT_MS = 60_000

export const SIGN_OUT_TIMEOUT_MS = 30_000

interface PendingOneShot {
  resolve: (text: string) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | undefined
  onText: ((delta: string) => void) | undefined
}

export interface OneShotRun {
  /** Once it aborts, the host cancels the one-shot. Without one it times out. */
  signal?: AbortSignal
  onText?: (delta: string) => void
}

/** The host's smallest Model unless `model` names another. */
export type OneShotAsk = Omit<OneShotRequest, 'model' | 'stream'> & {
  model?: string
}

interface PendingSignOut {
  resolve: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface Host {
  state: HostState
  timers: Set<ReturnType<typeof setTimeout>>
  oneShots: Map<string, PendingOneShot>
  signOut: PendingSignOut | null
  mcpSignIns: ReturnType<typeof createMcpSignIns>
}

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

function isMcpMessage(message: HostMessage): message is McpMessage {
  return MCP_MESSAGES.has(message.type)
}

export type HostStatus = Extract<
  ProviderStatus['status'],
  'starting' | 'ready' | 'restarting' | 'failed'
>

interface ProviderHostsOptions {
  spawn: (provider: ProviderId) => HostProcess
  /** The login shell's `PATH`, read once at launch and told to every host. */
  loginPath: Promise<string | null>
  onReplyEvent: (provider: ProviderId, event: ReplyEvent) => void
  onPromptRecorded: (provider: ProviderId, recorded: PromptRecorded) => void
  onPromptDropped: (provider: ProviderId, dropped: PromptDropped) => void
  onSessionCut: (provider: ProviderId, cut: SessionCutReport) => void
  onReplyRecorded: (provider: ProviderId, recorded: ReplyRecorded) => void
  onSignInUpdate: (provider: ProviderId, update: SignInUpdate) => void
  onModels: (provider: ProviderId, models: Model[]) => void
  onSandbox: (provider: ProviderId, probed: SandboxProbed) => void
  onSessionStore: (
    provider: ProviderId,
    request: SessionStoreRequest
  ) => SessionStoreValue
  onCapabilities: (provider: ProviderId, capabilities: Capabilities) => void
  onStatus: (provider: ProviderId, status: HostStatus) => void
  onMcpServerStatus: (status: McpServerStatus) => void
  onCrash: (provider: ProviderId) => void
}

export type ProviderHosts = ReturnType<typeof createProviderHosts>

export function createProviderHosts({
  spawn,
  loginPath,
  onReplyEvent,
  onPromptRecorded,
  onPromptDropped,
  onSessionCut,
  onReplyRecorded,
  onSignInUpdate,
  onModels,
  onSandbox,
  onSessionStore,
  onCapabilities,
  onStatus,
  onMcpServerStatus,
  onCrash,
}: ProviderHostsOptions) {
  const hosts = new Map<ProviderId, Host>()

  function answer(provider: ProviderId, request: SessionStoreRequest) {
    try {
      return {ok: true as const, value: onSessionStore(provider, request)}
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  function later(host: Host, ms: number, run: () => void) {
    const timer = setTimeout(() => {
      host.timers.delete(timer)
      run()
    }, ms)

    host.timers.add(timer)
  }

  function clearTimers(host: Host) {
    for (const timer of host.timers) clearTimeout(timer)
    host.timers.clear()
  }

  function settleOneShot(host: Host, {requestId, outcome}: OneShotFinished) {
    const pending = host.oneShots.get(requestId)

    if (!pending) return

    host.oneShots.delete(requestId)
    clearTimeout(pending.timer)

    if (outcome.ok) pending.resolve(outcome.text)
    else pending.reject(new Error(outcome.message))
  }

  function settleSignOut(host: Host, {outcome}: SignOutFinished) {
    const pending = host.signOut

    if (!pending) return

    host.signOut = null
    clearTimeout(pending.timer)

    if (outcome.ok) pending.resolve()
    else pending.reject(new Error(outcome.message))
  }

  function failWaiting(host: Host, message: string) {
    for (const pending of host.oneShots.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(message))
    }

    host.oneShots.clear()

    if (host.signOut) {
      clearTimeout(host.signOut.timer)
      host.signOut.reject(new Error(message))
      host.signOut = null
    }

    host.mcpSignIns.failAll(message)
  }

  function mcpMessage(provider: ProviderId, host: Host, message: McpMessage) {
    switch (message.type) {
      case 'MCP_SERVER_STATUS':
        onMcpServerStatus({...message, provider})
        break
      case 'MCP_SIGN_IN_PAGE':
        host.mcpSignIns.pageOpened(message.requestId, message.url)
        break
      case 'MCP_SIGN_IN_FINISHED':
        host.mcpSignIns.finished(message)
        break
      default:
        throw new Error('Unknown MCP message.')
    }
  }

  function send(host: Host, event: HostEvent) {
    const before = host.state
    host.state = hostTransition(before, event)

    return host.state !== before
  }

  async function tellLoginPath(host: Host, child: HostProcess) {
    const path = await loginPath

    if (childOf(host.state) === child) {
      child.post({type: 'login-shell.path', path})
    }
  }

  function watch(provider: ProviderId, host: Host, child: HostProcess) {
    onStatus(provider, 'starting')

    void tellLoginPath(host, child)

    // oxlint-disable-next-line complexity -- one branch per host message
    child.onMessage(raw => {
      const parsed = HostMessageSchema.safeParse(raw)

      if (!parsed.success || childOf(host.state) !== child) return

      const message = parsed.data

      if (isMcpMessage(message)) {
        mcpMessage(provider, host, message)
      } else if (message.type === 'HOST_READY') {
        const {smallestModel} = message

        if (!send(host, {type: 'becameReady', smallestModel})) return

        later(host, STABLE_AFTER_MS, () => send(host, {type: 'stayedUp'}))
        onCapabilities(provider, message.capabilities)
        onStatus(provider, 'ready')
      } else if (message.type === 'MODELS_CHANGED') {
        onModels(provider, message.models)
      } else if (message.type === 'SANDBOX_PROBED') {
        const {type: _type, ...probed} = message

        onSandbox(provider, probed)
      } else if (
        message.type === 'SIGN_IN_STEP' ||
        message.type === 'SIGN_IN_FINISHED'
      ) {
        onSignInUpdate(provider, message)
      } else if (message.type === 'PROMPT_RECORDED') {
        onPromptRecorded(provider, message)
      } else if (message.type === 'PROMPT_DROPPED') {
        onPromptDropped(provider, message)
      } else if (message.type === 'SESSION_CUT') {
        onSessionCut(provider, message)
      } else if (message.type === 'REPLY_RECORDED') {
        onReplyRecorded(provider, message)
      } else if (message.type === 'SIGN_OUT_FINISHED') {
        settleSignOut(host, message)
      } else if (message.type === 'ONE_SHOT_FINISHED') {
        settleOneShot(host, message)
      } else if (message.type === 'ONE_SHOT_TEXT') {
        host.oneShots.get(message.requestId)?.onText?.(message.delta)
      } else if (message.type === 'SESSION_STORE') {
        child.post({
          type: 'session-store.result',
          requestId: message.requestId,
          outcome: answer(provider, message.request),
        })
      } else {
        onReplyEvent(provider, message)
      }
    })

    child.onExit(() => {
      if (childOf(host.state) !== child) return

      send(host, {type: 'exited'})
      clearTimers(host)
      failWaiting(host, `The ${provider} host stopped unexpectedly.`)
      onCrash(provider)
      afterCrash(provider, host)
    })
  }

  function afterCrash(provider: ProviderId, host: Host) {
    const {state} = host

    switch (state.status) {
      case 'failed':
        onStatus(provider, 'failed')
        break
      case 'restarting':
        onStatus(provider, 'restarting')
        later(host, state.delayMs, () => {
          const child = spawn(provider)

          if (send(host, {type: 'spawned', child})) watch(provider, host, child)
        })
        break
      case 'starting':
      case 'ready':
        break
      // Main may have stopped the host while handling the crash.
      case 'stopped':
        break
      default:
        throw new Error('Unknown host state.')
    }
  }

  /** Marks the host stopped before killing it, so the exit isn't a crash. */
  function stop(provider: ProviderId) {
    const host = hosts.get(provider)

    if (!host) return

    hosts.delete(provider)
    clearTimers(host)
    failWaiting(host, `The ${provider} host was stopped.`)
    const child = childOf(host.state)
    send(host, {type: 'stopped'})
    child?.kill()
  }

  return {
    connect(provider: ProviderId) {
      if (hosts.has(provider)) return

      const child = spawn(provider)

      const host: Host = {
        state: startingHost(child),
        timers: new Set(),
        oneShots: new Map(),
        signOut: null,
        mcpSignIns: createMcpSignIns(),
      }

      hosts.set(provider, host)
      watch(provider, host, child)
    },

    ready(provider: ProviderId): boolean {
      return hosts.get(provider)?.state.status === 'ready'
    },

    send(provider: ProviderId, command: HostCommand) {
      const host = hosts.get(provider)
      const child = host ? childOf(host.state) : null

      if (!child) throw new Error(`The ${provider} host is not running.`)

      child.post(command)
    },

    async runOneShot(
      provider: ProviderId,
      {model: asked, ...request}: OneShotAsk,
      {signal, onText}: OneShotRun = {}
    ): Promise<string> {
      const host = hosts.get(provider)

      const model =
        host?.state.status === 'ready'
          ? (asked ?? host.state.smallestModel)
          : null

      if (host?.state.status !== 'ready' || !model) {
        throw new Error(`The ${provider} host can’t run a one-shot.`)
      }

      signal?.throwIfAborted()

      const {child} = host.state
      const {oneShots} = host
      const requestId = randomUUID()

      return new Promise<string>((resolve, reject) => {
        function cancel(error: Error) {
          if (!oneShots.delete(requestId)) return

          reject(error)
          child.post({type: 'one-shot.cancel', requestId})
        }

        const timer = signal
          ? undefined
          : setTimeout(() => {
              cancel(new Error(`The ${provider} host took too long to answer.`))
            }, ONE_SHOT_TIMEOUT_MS)

        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            cancel(new Error('The one-shot was stopped.'))
          },
          {once: true}
        )

        oneShots.set(requestId, {resolve, reject, timer, onText})
        child.post({
          type: 'one-shot.run',
          requestId,
          request: {...request, model, ...(onText ? {stream: true} : {})},
        })
      })
    },

    /** Resolves once the vendor program holds no sign-in. One at a time. */
    async signOut(
      provider: ProviderId,
      vendorProgram: SignInRequest
    ): Promise<void> {
      const host = hosts.get(provider)
      const name = PROVIDER_NAMES[provider]

      if (host?.state.status !== 'ready') {
        throw new Error(`${name} isn’t running, so it can’t sign out now.`)
      }

      if (host.signOut) throw new Error(`${name} is already signing out.`)

      const {child} = host.state

      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          host.signOut = null
          reject(new Error(`${name} took too long to sign out.`))
        }, SIGN_OUT_TIMEOUT_MS)

        host.signOut = {resolve, reject, timer}
        child.post({type: 'sign-out', vendorProgram})
      })
    },

    /** Resolves once the Provider's vendor program holds the server's tokens. */
    async mcpSignIn(
      provider: ProviderId,
      request: McpSignInRequest,
      openPage: (url: string) => void
    ): Promise<void> {
      const host = hosts.get(provider)

      if (host?.state.status !== 'ready') {
        throw new Error(
          `Connect ${PROVIDER_NAMES[provider]} to sign in to this server.`
        )
      }

      const {child} = host.state

      return host.mcpSignIns.start(
        command => child.post(command),
        request,
        openPage
      )
    },

    cancelMcpSignIn(provider: ProviderId, serverId: string) {
      const host = hosts.get(provider)

      if (host?.state.status !== 'ready') return

      const {child} = host.state
      host.mcpSignIns.cancel(command => child.post(command), serverId)
    },

    stop,

    stopAll() {
      for (const provider of hosts.keys()) stop(provider)
    },
  }
}
