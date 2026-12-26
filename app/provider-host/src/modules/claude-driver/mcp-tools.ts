import type {
  HookCallbackMatcher,
  McpServerStatus,
} from '@anthropic-ai/claude-agent-sdk'

import {z} from 'zod'

export interface SessionMcpTools {
  isReadOnly(toolName: string): Promise<boolean>
}

const MCP_TOOLS = 'mcp__.*'

const HookInputSchema = z.looseObject({tool_name: z.string()})

const NOT_IN_NAMES = /[^\w-]/gu

function mcpToolName(server: string, tool: string) {
  return `mcp__${server.replaceAll(NOT_IN_NAMES, '_')}__${tool.replaceAll(NOT_IN_NAMES, '_')}`
}

export function createMcpTools(
  report: (servers: McpServerStatus[]) => void
): SessionMcpTools & {
  readFrom(read: () => Promise<McpServerStatus[]>): void
} {
  let read: (() => Promise<McpServerStatus[]>) | null = null
  let readOnly = new Map<string, boolean>()

  async function reread() {
    if (!read) return

    const servers = await read()
    report(servers)

    readOnly = new Map(
      servers.flatMap(server =>
        (server.tools ?? []).map(tool => [
          mcpToolName(server.name, tool.name),
          tool.annotations?.readOnly === true,
        ])
      )
    )
  }

  return {
    readFrom(next) {
      read = next
    },
    async isReadOnly(name) {
      if (!readOnly.has(name)) await reread().catch(() => undefined)

      return readOnly.get(name) ?? false
    },
  }
}

export function mcpToolsHook(mcpTools: SessionMcpTools): HookCallbackMatcher {
  return {
    matcher: MCP_TOOLS,
    hooks: [
      async input => {
        const {tool_name: toolName} = HookInputSchema.parse(input)

        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            ...((await mcpTools.isReadOnly(toolName))
              ? {permissionDecision: 'allow'}
              : {}),
          },
        }
      },
    ],
  }
}
