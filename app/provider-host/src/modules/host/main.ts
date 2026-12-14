import type {SessionStoreClient} from '#modules/session-store/main'
import type {
  HostCommand,
  HostMessage,
  McpSignInFinished,
  McpSignInRequest,
  OneShotFinished,
  OneShotRequest,
  ProviderDriver,
  ReplyRequest,
  SignInRequest,
} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {createClaudeDriver} from '#modules/claude-driver/main'
import {createCodexDriver} from '#modules/codex-driver/main'
import {createFakeDriver} from '#modules/fake-driver/main'
import {createSessionStoreClient} from '#modules/session-store/main'
import {HostCommandSchema} from '@uz/contract/host'
import {PROVIDER_CAPABILITIES} from '@uz/contract/provider-capabilities'
import {signInFailed} from '@uz/contract/providers'

const CONNECT_COMMAND_TYPES = [
  'sign-in.start',
  'sign-in.page-opened',
  'sign-in.code',
  'sign-in.cancel',
] as const satisfies readonly HostCommand['type'][]

type ConnectCommand = Extract<
  HostCommand,
  {type: (typeof CONNECT_COMMAND_TYPES)[number]}
>

const CONNECT_COMMANDS = new Set<HostCommand['type']>(CONNECT_COMMAND_TYPES)

function isConnect(command: HostCommand): command is ConnectCommand {
  return CONNECT_COMMANDS.has(command.type)
}

const SETTLE_COMMAND_TYPES = [
  'session-store.result',
  'login-shell.path',
] as const satisfies readonly HostCommand['type'][]

type SettleCommand = Extract<
  HostCommand,
  {type: (typeof SETTLE_COMMAND_TYPES)[number]}
>

const SETTLE_COMMANDS = new Set<HostCommand['type']>(SETTLE_COMMAND_TYPES)

function isSettle(command: HostCommand): command is SettleCommand {
  return SETTLE_COMMANDS.has(command.type)
}

export interface HostPort {
  postMessage(message: HostMessage): void
  on(event: 'message', listener: (event: {data: unknown}) => void): void
}

export async function runHost(
  port: HostPort,
  createDriver: (
    store: SessionStoreClient,
    loginPath: Promise<string | undefined>
  ) => ProviderDriver
) {
  const store = createSessionStoreClient(message => port.postMessage(message))
  const loginPath = Promise.withResolvers<string | undefined>()
  const driver = createDriver(store, loginPath.promise)
  const oneShotsRunning = new Map<string, AbortController>()
  const mcpSignInsRunning = new Map<string, AbortController>()

  async function stream(request: ReplyRequest) {
    const {treeId, replyId} = request

    try {
      for await (const event of driver.startReply(request)) {
        port.postMessage(event)
      }
    } catch (error) {
      port.postMessage({
        type: 'RUN_FINISHED',
        treeId,
        replyId,
        status: 'failed',
        failure: {
          code: 'driver-error',
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }

  async function signIn(request: SignInRequest) {
    try {
      for await (const update of driver.signIn(request)) {
        port.postMessage(update)
      }
    } catch (error) {
      port.postMessage(
        signInFailed(
          'failed',
          error instanceof Error ? error.message : String(error)
        )
      )
    }
  }

  async function cut(command: Extract<HostCommand, {type: 'session.cut'}>) {
    const {treeId, replyId, session, subagentIds, vendorProgram} = command

    const made = await driver
      .cutSession({session, subagentIds, vendorProgram})
      .catch(() => false)

    if (made) {
      port.postMessage({
        type: 'SESSION_CUT',
        treeId,
        replyId,
        dropFrom: session.dropFrom,
      })
    }
  }

  async function listModels(vendorProgram: SignInRequest) {
    const models = await driver.listModels(vendorProgram).catch(() => null)

    if (models) port.postMessage({type: 'MODELS_CHANGED', models})
  }

  async function oneShot({
    requestId,
    request,
  }: Extract<HostCommand, {type: 'one-shot.run'}>) {
    const cancel = new AbortController()
    oneShotsRunning.set(requestId, cancel)

    const outcome = await oneShotOutcome(request, cancel.signal, delta => {
      port.postMessage({type: 'ONE_SHOT_TEXT', requestId, delta})
    })

    oneShotsRunning.delete(requestId)

    port.postMessage({type: 'ONE_SHOT_FINISHED', requestId, outcome})
  }

  async function oneShotOutcome(
    request: OneShotRequest,
    signal: AbortSignal,
    onText: (delta: string) => void
  ): Promise<OneShotFinished['outcome']> {
    const streamed = request.stream ? onText : undefined

    try {
      return {
        ok: true,
        text: await driver.runOneShot(request, signal, streamed),
      }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async function mcpSignIn(requestId: string, request: McpSignInRequest) {
    const cancel = new AbortController()
    mcpSignInsRunning.set(requestId, cancel)

    const outcome = await mcpSignInOutcome(requestId, request, cancel.signal)
    mcpSignInsRunning.delete(requestId)

    port.postMessage({type: 'MCP_SIGN_IN_FINISHED', requestId, outcome})
  }

  async function mcpSignInOutcome(
    requestId: string,
    request: McpSignInRequest,
    signal: AbortSignal
  ): Promise<McpSignInFinished['outcome']> {
    try {
      await driver.mcpSignIn(
        request,
        url => port.postMessage({type: 'MCP_SIGN_IN_PAGE', requestId, url}),
        signal
      )

      return {ok: true}
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  function connect(command: ConnectCommand) {
    switch (command.type) {
      case 'sign-in.start':
        void signIn(command.request)
        break
      case 'sign-in.page-opened':
        driver.signInPageOpened()
        break
      case 'sign-in.code':
        driver.submitSignInCode(command.code)
        break
      case 'sign-in.cancel':
        driver.cancelSignIn()
        break
    }
  }

  function settle(command: SettleCommand) {
    switch (command.type) {
      case 'session-store.result':
        store.settle(command.requestId, command.outcome)
        break
      case 'login-shell.path':
        loginPath.resolve(command.path ?? undefined)
        break
    }
  }

  // oxlint-disable-next-line complexity -- one case per host command
  function run(command: HostCommand) {
    if (isConnect(command)) {
      connect(command)

      return
    }

    if (isSettle(command)) {
      settle(command)

      return
    }

    switch (command.type) {
      case 'reply.start':
        void stream(command.request)
        break
      case 'reply.stop':
        void driver.stop(command.replyId).catch(() => undefined)
        break
      case 'approval.answer':
        void driver
          .answerApproval(command.approvalId, command.answer)
          .catch(() => undefined)
        break
      case 'session.cut':
        void cut(command)
        break
      case 'session.delete':
        void driver
          .deleteSessions({
            sessionIds: command.sessionIds,
            vendorProgram: command.vendorProgram,
          })
          .catch(() => undefined)
        break
      case 'session.forget':
        void driver
          .forgetSessions({
            sessionIds: command.sessionIds,
            vendorProgram: command.vendorProgram,
          })
          .catch(() => undefined)
        break
      case 'one-shot.run':
        void oneShot(command)
        break
      case 'one-shot.cancel':
        oneShotsRunning.get(command.requestId)?.abort()
        break
      case 'mcp.sign-in':
        void mcpSignIn(command.requestId, command.request)
        break
      case 'mcp.sign-in-cancel':
        mcpSignInsRunning.get(command.requestId)?.abort()
        break
      case 'mcp.check':
        void driver.checkMcpServers(command.request).catch(() => undefined)
        break
      case 'models.list':
        void listModels(command.vendorProgram)
        break
      case 'sandbox.probe':
        void driver.probeSandbox(command.vendorProgram).catch(() => undefined)
        break
    }
  }

  driver.onModelsChanged(models => {
    port.postMessage({type: 'MODELS_CHANGED', models})
  })

  driver.onSandboxProbed(probed => {
    port.postMessage({type: 'SANDBOX_PROBED', ...probed})
  })

  driver.onMcpServerStatus(status => {
    port.postMessage(status)
  })

  port.on('message', ({data}) => {
    const command = HostCommandSchema.safeParse(data)

    if (command.success) run(command.data)
  })

  port.postMessage({
    type: 'HOST_READY',
    smallestModel: await driver.smallestModel().catch(() => null),
    capabilities: driver.capabilities,
  })
}

function driverFor(
  provider: ProviderId,
  store: SessionStoreClient,
  loginPath: Promise<string | undefined>
) {
  if (process.argv.includes('--fake')) {
    return createFakeDriver({capabilities: PROVIDER_CAPABILITIES[provider]})
  }

  return provider === 'claude'
    ? createClaudeDriver({store})
    : createCodexDriver({store, loginPath})
}

export function startHost(provider: ProviderId) {
  void runHost(process.parentPort, (store, loginPath) =>
    driverFor(provider, store, loginPath)
  )
}
