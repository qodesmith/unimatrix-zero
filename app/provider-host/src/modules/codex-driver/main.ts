import type {WhenIdle} from '#modules/idle/main'
import type {SessionStoreClient} from '#modules/session-store/main'
import type {CodexCommand, SpawnCodex} from './app-server'
import type {
  McpCheckRequest,
  McpSignInRequest,
  ProviderDriver,
  SignInRequest,
} from '@uz/contract/host'

import {createApprovals} from '#modules/approvals/main'
import {idleFor} from '#modules/idle/main'
import {
  macHasDeveloperTools,
  withAppFolders,
} from '#modules/vendor-environment/main'
import {PROVIDER_CAPABILITIES} from '@uz/contract/provider-capabilities'
import {getProgramReady, programOf} from '@uz/vendor-program'
import {spawn} from 'node:child_process'
import fs from 'node:fs'

import {startAppServer} from './app-server'
import {codexArgs, codexEnvironment} from './environment'
import {MCP_CHECK_TIMEOUT_MS, checkMcpOn} from './mcp-check'
import {codexTakes, createMcpStatuses} from './mcp-servers'
import {MCP_SIGN_IN_TIMEOUT_MS, signInToMcp} from './mcp-sign-in'
import {portFree} from './port'
import {SIGN_IN_TIMEOUT_MS, createCodexSignIn} from './sign-in'
import {IDLE_CLOSE_MS, createCodexReplies} from './streaming'

async function notYet(): Promise<never> {
  throw new Error('ChatGPT can’t do this yet.')
}

export function spawnCodex(
  {command, args}: CodexCommand,
  {cwd, env}: {cwd: string; env: Record<string, string>}
) {
  return spawn(command, args, {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
}

interface CodexDriverOptions {
  store: SessionStoreClient
  spawn?: SpawnCodex
  commandFor?: (path: string) => CodexCommand
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  hasDeveloperTools?: typeof macHasDeveloperTools
  loginPath?: Promise<string | undefined>
  whenIdle?: WhenIdle
  timeoutMs?: number
}

export function createCodexDriver({
  store,
  spawn: start = spawnCodex,
  commandFor = path => ({command: path, args: []}),
  env = process.env,
  platform = process.platform,
  hasDeveloperTools = macHasDeveloperTools,
  loginPath = Promise.resolve(undefined),
  whenIdle = idleFor(IDLE_CLOSE_MS),
  timeoutMs = SIGN_IN_TIMEOUT_MS,
}: CodexDriverOptions): ProviderDriver {
  const mcpStatuses = createMcpStatuses()

  /**
   * Codex on Linux runs no login shell (ADR 0026), so it gets the `PATH` one
   * would set. The app's own folder still goes last.
   */
  async function withLoginPath(base: NodeJS.ProcessEnv) {
    if (platform !== 'linux') return base

    const found = await loginPath

    return found === undefined ? base : {...base, PATH: found}
  }

  async function open(request: SignInRequest) {
    const {program, configDir} = request

    if (!program) throw new Error('The manifest names no Codex program.')

    fs.mkdirSync(configDir, {recursive: true, mode: 0o700})

    const {command, args} = commandFor(programOf(program))

    const base = await withAppFolders(
      await withLoginPath(env),
      request,
      hasDeveloperTools
    )

    const server = await startAppServer(
      start,
      {command, args: [...args, ...codexArgs(platform)]},
      {cwd: configDir, env: codexEnvironment(base, configDir)}
    )

    mcpStatuses.watch(server)

    return server
  }

  const approvals = createApprovals()

  const replies = createCodexReplies({
    store,
    open,
    whenIdle,
    approvals,
    platform,
  })

  /** On an app-server of its own: Codex keeps the tokens in `CODEX_HOME`. */
  async function mcpSignIn(
    {server: mcp, vendorProgram}: McpSignInRequest,
    openPage: (url: string) => void,
    signal: AbortSignal
  ) {
    mcpStatuses.expect([mcp])
    const server = await open(vendorProgram)

    try {
      await signInToMcp({
        server,
        mcp,
        openPage,
        signal,
        timeoutMs: MCP_SIGN_IN_TIMEOUT_MS,
      })
    } finally {
      await server.close()
    }

    replies.mcpSignedIn(mcp.id)
  }

  /** On an app-server of its own, like a sign-in. */
  async function checkMcpServers({servers, vendorProgram}: McpCheckRequest) {
    if (!servers.some(codexTakes)) return

    const server = await open(vendorProgram)

    try {
      await checkMcpOn({
        server,
        statuses: mcpStatuses,
        servers,
        timeoutMs: MCP_CHECK_TIMEOUT_MS,
      })
    } finally {
      await server.close()
    }
  }

  return {
    capabilities: PROVIDER_CAPABILITIES.chatgpt,
    ...createCodexSignIn({getProgramReady, open, portFree, timeoutMs}),
    readConnection: notYet,
    listModels: replies.listModels,
    onModelsChanged: () => undefined,
    smallestModel: async () => null,
    readUsage: notYet,
    startReply: request => {
      mcpStatuses.expect(request.mcpServers)

      return replies.startReply(request)
    },
    stop: replies.stop,
    answerApproval: async (approvalId, answer) => {
      approvals.answer(approvalId, answer)
    },
    forkSession: notYet,
    cutSession: replies.cutSession,
    runOneShot: notYet,
    mcpSignIn,
    checkMcpServers,
    onMcpServerStatus: listener => {
      mcpStatuses.listen(listener)
    },
  }
}
