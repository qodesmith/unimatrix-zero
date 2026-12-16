import type {ReadModels} from './models'
import type {ClaudeSignInDeps} from './sign-in'
import type {ClaudeRepliesDeps} from './streaming'
import type {SpawnOptions} from '@anthropic-ai/claude-agent-sdk'
import type {ProviderDriver, SignInRequest} from '@uz/contract/host'

import {createApprovals} from '#modules/approvals/main'
import {idleFor} from '#modules/idle/main'
import {
  createProbeFeed,
  probeClaudeSandbox,
  probeDeps,
} from '#modules/sandbox/main'
import {
  macHasDeveloperTools,
  withAppFolders,
  withFolderFirst,
} from '#modules/vendor-environment/main'
import {query} from '@anthropic-ai/claude-agent-sdk'
import {PROVIDER_CAPABILITIES} from '@uz/contract/provider-capabilities'
import {getProgramReady} from '@uz/vendor-program'
import {spawn} from 'node:child_process'

import {readAccount} from './account'
import {createSessionDeletion} from './deletion'
import {claudeEnvironment} from './environment'
import {HEARD_WITHIN_MS} from './heard'
import {signOut, startLogin} from './login'
import {MCP_CHECK_TIMEOUT_MS, checkMcpServers} from './mcp-check'
import {MCP_SIGN_IN_TIMEOUT_MS, signInToMcpServer} from './mcp-sign-in'
import {createMcpStatusFeed} from './mcp-status'
import {createModelList} from './models'
import {runClaudeOneShot} from './one-shot'
import {REFRESH_IDLE_MS} from './refresh'
import {SIGN_IN_TIMEOUT_MS, createClaudeSignIn} from './sign-in'
import {createClaudeSignOut} from './sign-out'
import {createClaudeReplies} from './streaming'
import {createUsageFeed} from './usage-feed'
import {IDLE_CLOSE_MS, MAX_WARM} from './warm'

/**
 * Claude Code's alias for its current Haiku. The SDK lists Models only from a
 * running `claude`, with no size to rank them by.
 */
const SMALLEST_MODEL = 'haiku'

async function notYet(): Promise<never> {
  throw new Error('Claude can’t do this yet.')
}

export function spawnClaude({command, args, cwd, env, signal}: SpawnOptions) {
  return spawn(command, args, {
    cwd,
    env,
    signal,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
}

function readModelsWith(hostEnv: ClaudeSignInDeps['hostEnv']): ReadModels {
  return async request => {
    const {program, configDir} = request

    if (!program) throw new Error('The manifest names no Claude program.')

    const {models} = await readAccount({
      program: program.path,
      env: claudeEnvironment(await hostEnv(request), configDir),
      cwd: configDir,
    })

    return models
  }
}

type ClaudeDriverOptions = Pick<ClaudeRepliesDeps, 'store'> &
  Partial<
    Omit<
      ClaudeRepliesDeps,
      | 'store'
      | 'learnModels'
      | 'resolveModel'
      | 'hostEnv'
      | 'probeSandbox'
      | 'approvals'
      | 'mcpStatus'
      | 'usage'
    >
  > & {
    env?: NodeJS.ProcessEnv
    hasDeveloperTools?: typeof macHasDeveloperTools
    probe?: ProviderDriver['probeSandbox']
  }

export function createClaudeDriver({
  store,
  query: run = query,
  spawn: start = spawnClaude,
  env = process.env,
  platform = process.platform,
  hasDeveloperTools = macHasDeveloperTools,
  whenIdle = idleFor(IDLE_CLOSE_MS),
  maxWarm = MAX_WARM,
  whenSilent = idleFor(HEARD_WITHIN_MS),
  refreshIdle = idleFor(REFRESH_IDLE_MS),
  probe = async vendorProgram =>
    probeClaudeSandbox(vendorProgram, probeDeps(platform)),
}: ClaudeDriverOptions): ProviderDriver {
  // Every `claude` runs `git` as it starts, a one-shot's with no tools too.
  async function hostEnv(vendorProgram: SignInRequest) {
    return withFolderFirst(
      await withAppFolders(env, vendorProgram, hasDeveloperTools),
      vendorProgram.helpers?.folder
    )
  }

  const {probeSandbox, onSandboxProbed} = createProbeFeed(probe)

  const models = createModelList(readModelsWith(hostEnv))
  const approvals = createApprovals()
  const mcpStatus = createMcpStatusFeed()
  const usage = createUsageFeed()

  const replies = createClaudeReplies({
    store,
    query: run,
    spawn: start,
    hostEnv,
    probeSandbox,
    whenIdle,
    maxWarm,
    whenSilent,
    platform,
    learnModels: models.learn,
    resolveModel: models.resolve,
    approvals,
    mcpStatus,
    usage,
    refreshIdle,
  })

  return {
    capabilities: PROVIDER_CAPABILITIES.claude,
    ...createClaudeSignIn({
      getProgramReady,
      commandFor: path => ({command: path, args: []}),
      startLogin,
      readAccount,
      signOut,
      learnModels: models.learn,
      hostEnv,
      closeSessions: replies.signingIn,
      reportUsage: usage.report,
      timeoutMs: SIGN_IN_TIMEOUT_MS,
    }),
    signOut: createClaudeSignOut({
      closeSessions: replies.signingIn,
      hostEnv,
      logOut: signOut,
    }),
    readConnection: notYet,
    listModels: models.list,
    onModelsChanged: models.onChanged,
    probeSandbox,
    onSandboxProbed,
    smallestModel: async () => SMALLEST_MODEL,
    readUsage: replies.readUsage,
    onUsage: usage.on,
    startReply: replies.startReply,
    stop: replies.stop,
    answerApproval: async (approvalId, answer) => {
      approvals.answer(approvalId, answer)
    },
    forkSession: notYet,
    cutSession: replies.cutSession,
    deleteSessions: createSessionDeletion(),
    // A new `claude` resumes from the app's copy, never `claude`'s own.
    forgetSessions: async ({sessionIds}) => {
      replies.forgetSessions(sessionIds)
    },
    runOneShot: async (request, signal, onText) =>
      runClaudeOneShot(
        {query: run, env: await hostEnv(request.vendorProgram), store},
        request,
        signal,
        onText
      ),
    mcpSignIn: async (request, openPage, signal) => {
      await signInToMcpServer(
        {
          query: run,
          env: await hostEnv(request.vendorProgram),
          timeoutMs: MCP_SIGN_IN_TIMEOUT_MS,
        },
        request,
        openPage,
        signal
      )
      replies.mcpSignedIn(request.server.id)
      // Nothing else reports status until the next Reply.
      mcpStatus.report(
        [{name: request.server.id, status: 'connected'}],
        [request.server]
      )
    },
    checkMcpServers: async request => {
      await checkMcpServers(
        {
          query: run,
          env: await hostEnv(request.vendorProgram),
          timeoutMs: MCP_CHECK_TIMEOUT_MS,
        },
        request,
        mcpStatus.check(request.servers)
      )
    },
    onMcpServerStatus: mcpStatus.on,
  }
}
