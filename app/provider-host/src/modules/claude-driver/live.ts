import type {SessionStoreClient} from '#modules/session-store/main'
import type {McpStatusFeed} from './mcp-status'
import type {SessionApprovals} from './permissions'
import type {Restore} from './resumption'
import type {ClaudeSession, QueryFn} from './session'
import type {
  ModelInfo,
  Options,
  SpawnedProcess,
  SpawnOptions,
} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest, SessionFile} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {PermissionMode} from '@uz/contract/permissions'
import type {SandboxAvailability} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {SkillConfig} from '@uz/contract/skills'
import type {TreeTools} from '@uz/contract/tools'

import {createMcpTools} from './mcp-tools'
import {replyOptions} from './options'
import {resumption, servedThrough} from './resumption'
import {openSession} from './session'
import {
  appSessionStore,
  projectKeyOf,
  restoreFiles,
  underOneKey,
} from './transcripts'

export interface Live extends ClaudeSession {
  model: string
  compactionSettings: CompactionSettings
  systemPrompt: string
  tools: TreeTools
  mcpServers: McpServerConfig[]
  skills: SkillConfig[]
  permissionMode: PermissionMode
  asking: SessionApprovals
  restore: Restore
  store: SessionStoreClient
  projectKey: string
  activeConfigDir: () => string
  saved: Set<string>
}

interface LiveDeps {
  store: SessionStoreClient
  query: QueryFn
  spawn: (options: SpawnOptions) => SpawnedProcess
  platform: NodeJS.Platform
  learnModels: (models: ModelInfo[]) => void
  mcpStatus: McpStatusFeed
}

export function storeFor(store: SessionStoreClient, request: ReplyRequest) {
  return underOneKey(store, projectKeyOf(request.vendorProgram.configDir))
}

export function startLive(
  deps: LiveDeps,
  request: ReplyRequest,
  restore: Restore,
  {
    files,
    env,
    probed,
  }: {
    files: SessionFile[]
    env: NodeJS.ProcessEnv
    probed: SandboxAvailability
  },
  program: NonNullable<ReplyRequest['vendorProgram']['program']>
): Live {
  const {configDir} = request.vendorProgram
  const projectKey = projectKeyOf(request.workingCopy)
  const {resume, fork, upTo} = resumption(request.session, restore)
  let activeConfigDir = configDir
  const appCopy = storeFor(deps.store, request)
  const asking: SessionApprovals = {current: null}

  const mcpTools = createMcpTools(servers => {
    deps.mcpStatus.report(servers, request.mcpServers)
  })

  const sessionStore = appSessionStore(appCopy, servedThrough(request.session))

  // The fallback resumes from the transcript written back, not the store.
  const store =
    restore === 'file'
      ? {...sessionStore, load: async () => null, listSubkeys: async () => []}
      : sessionStore

  const options: Options = {
    ...replyOptions(
      request,
      program.path,
      env,
      deps.platform,
      probed,
      asking,
      mcpTools
    ),
    ...(resume ? {resume} : {}),
    ...(fork ? {forkSession: true} : {}),
    ...(upTo ? {resumeSessionAt: upTo} : {}),
    sessionStore: store,
    // So a Reply the app quits in keeps its Prompt.
    sessionStoreFlush: 'eager',
    spawnClaudeCodeProcess: spawnOptions => {
      activeConfigDir = spawnOptions.env.CLAUDE_CONFIG_DIR ?? configDir

      if (resume) {
        restoreFiles(
          {configDir: activeConfigDir, projectKey, sessionId: resume},
          files
        )
      }

      return deps.spawn(spawnOptions)
    },
  }

  const session = openSession(deps.query, options)
  mcpTools.readFrom(async () => session.mcpServerStatus())

  void session
    .models()
    .then(deps.learnModels)
    .catch(() => undefined)

  return Object.assign(session, {
    model: request.model,
    compactionSettings: request.compactionSettings,
    systemPrompt: request.systemPrompt,
    tools: request.tools,
    mcpServers: request.mcpServers,
    skills: request.skills,
    permissionMode: request.permissionMode,
    asking,
    restore,
    store: appCopy,
    projectKey,
    activeConfigDir: () => activeConfigDir,
    saved: new Set(fork ? [] : files.map(file => file.path)),
  })
}
