import type {SessionMcpTools} from './mcp-tools'
import type {SessionApprovals} from './permissions'
import type {Options} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {CompactionSettings} from '@uz/contract/settings'
import type {SkillConfig} from '@uz/contract/skills'
import type {TreeTools} from '@uz/contract/tools'

import {explainingLabels} from '#modules/thread-replay/main'

import {claudeReplyEnvironment} from './environment'
import {permissionOptions} from './permissions'
import {sandboxSettings} from './sandbox-settings'
import {SKILL_SET_PLUGIN, skillSetFolder} from './skill-set'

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
  skills: SkillConfig[]
) {
  return [
    ...TOOLS,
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

  const path = skillSetFolder(skills, vendorProgram.configDir, platform)

  return {
    plugins: [{type: 'local', path}],
    // Else the Skill tool lists the built-in Skills too.
    ...(tools.claudeBuiltInSkills
      ? {}
      : {skills: skills.map(({name}) => `${SKILL_SET_PLUGIN}:${name}`)}),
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
  asking: SessionApprovals,
  mcpTools: SessionMcpTools
): Options {
  const {sandbox, permissions} = sandboxSettings(request, platform)

  return {
    pathToClaudeCodeExecutable: programPath,
    env: claudeReplyEnvironment(env, request.vendorProgram.configDir),
    cwd: request.workingCopy,
    settingSources: [],
    settings: {
      autoMemoryEnabled: false,
      ...claudeSettingsOf(request.compactionSettings),
      ...(permissions && {permissions}),
    },
    ...(sandbox && {sandbox}),
    tools: toolsOn(platform, request.tools, request.skills),
    ...skillOptions(request, platform),
    disallowedTools: ['Agent'],
    ...permissionOptions(
      request,
      asking,
      request.mcpServers.length > 0 || request.tools.claudeConnectors
        ? mcpTools
        : null
    ),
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
