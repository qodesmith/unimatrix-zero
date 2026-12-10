import type {SessionMcpTools} from './mcp-tools'
import type {SessionApprovals} from './permissions'
import type {Options} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {SandboxAvailability} from '@uz/contract/providers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {SkillConfig} from '@uz/contract/skills'
import type {TreeTools} from '@uz/contract/tools'

import {explainingLabels} from '#modules/thread-replay/main'

import {claudeReplyEnvironment} from './environment'
import {permissionOptions} from './permissions'
import {sandboxSettings} from './sandbox-settings'
import {skillSet} from './skill-set'
import {subagentOptions} from './subagent-options'

/**
 * Named one by one: Claude Code's preset adds tools that outlive the Reply or
 * leave the Tree's folder, such as cron jobs and worktrees.
 */
const TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'NotebookEdit']

const WEB_TOOLS = ['WebFetch', 'WebSearch']

/**
 * On a PC with no Git Bash `claude` offers no `Bash`, so without `PowerShell`
 * the AI could run no command at all (ADR 0026).
 */
function toolsOn(
  platform: NodeJS.Platform,
  tools: TreeTools,
  skills: SkillConfig[],
  subagentTools: string[]
) {
  return [
    ...TOOLS,
    ...subagentTools,
    ...(platform === 'win32' ? ['PowerShell'] : []),
    ...(tools.webSearch ? WEB_TOOLS : []),
    // `claude` offers every Skill through this tool alone.
    ...(tools.claudeBuiltInSkills || skills.length > 0 ? ['Skill'] : []),
  ]
}

function skillOptions(
  {skills, tools, vendorProgram}: ReplyRequest,
  platform: NodeJS.Platform
): Pick<Options, 'plugins' | 'skills'> {
  if (skills.length === 0) return {}

  const {folders, allowed} = skillSet(skills, vendorProgram.configDir, platform)

  return {
    plugins: folders.map(path => ({type: 'local', path})),
    // Else the Skill tool lists the built-in Skills too.
    ...(tools.claudeBuiltInSkills ? {} : {skills: allowed}),
  }
}

/** `claude` expands each `${VAR}` in them itself. */
export function mcpServersOf(
  servers: McpServerConfig[]
): Options['mcpServers'] {
  return Object.fromEntries(
    servers.map(({id, transport}) => [
      id,
      transport.type === 'stdio'
        ? {
            type: 'stdio',
            command: transport.command,
            args: transport.args,
            env: transport.env,
          }
        : {
            type: transport.type,
            url: transport.url,
            headers: transport.headers,
          },
    ])
  )
}

function claudeSettingsOf({auto, threshold}: CompactionSettings) {
  return {
    ...(auto ? {} : {autoCompactEnabled: false}),
    ...(threshold === null ? {} : {autoCompactWindow: threshold}),
  }
}

export function replyOptions(
  request: ReplyRequest,
  programPath: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  probed: SandboxAvailability,
  asking: SessionApprovals,
  mcpTools: SessionMcpTools
): Options {
  const {sandbox, permissions} = sandboxSettings(request, probed, platform)
  const subagents = subagentOptions(request)

  const asked = permissionOptions(
    request,
    asking,
    request.mcpServers.length > 0 || request.tools.claudeConnectors
      ? mcpTools
      : null
  )

  return {
    pathToClaudeCodeExecutable: programPath,
    env: {
      ...claudeReplyEnvironment(env, request.vendorProgram.configDir),
      ...subagents.env,
    },
    cwd: request.workingCopy,
    settingSources: [],
    settings: {
      autoMemoryEnabled: false,
      ...claudeSettingsOf(request.compactionSettings),
      ...(permissions && {permissions}),
    },
    ...(sandbox && {sandbox}),
    tools: toolsOn(platform, request.tools, request.skills, subagents.tools),
    ...skillOptions(request, platform),
    ...subagents.options,
    ...asked,
    hooks: {
      ...asked.hooks,
      PreToolUse: [...(asked.hooks?.PreToolUse ?? []), ...subagents.hooks],
    },
    // On, `claude` loads no MCP servers but these, so the account's connectors stay out.
    strictMcpConfig: !request.tools.claudeConnectors,
    mcpServers: mcpServersOf(request.mcpServers),
    // Else a Prompt such as `/compact` is run as a `claude` command.
    verbatimPrompts: true,
    includePartialMessages: true,
    thinking: {type: 'adaptive', display: 'summarized'},
    // On every open, and rendered afresh: else `claude` keeps the first.
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: explainingLabels(request.systemPrompt, request.thread),
      snapshot: false,
    },
    model: request.model,
  }
}
