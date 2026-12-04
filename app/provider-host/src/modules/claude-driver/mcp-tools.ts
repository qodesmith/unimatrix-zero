import type {
  HookCallbackMatcher,
  McpServerStatus,
} from '@anthropic-ai/claude-agent-sdk'

import {z} from 'zod'

export interface SessionMcpTools {
  /** Whether the tool's server marks it read-only, by its `mcp__` name. */
  isReadOnly(toolName: string): Promise<boolean>
}

/** A matcher with more than letters, digits, `_` and `|` is a pattern. */
const MCP_TOOLS = 'mcp__.*'

const HookInputSchema = z.looseObject({tool_name: z.string()})

/** `claude` makes each other character of a server's or a tool's name `_`. */
const NOT_IN_NAMES = /[^\w-]/gu

function mcpToolName(server: string, tool: string) {
  return `mcp__${server.replaceAll(NOT_IN_NAMES, '_')}__${tool.replaceAll(NOT_IN_NAMES, '_')}`
}

/**
 * A session's MCP tools, read from `claude` once `readFrom` names how, and
 * again whenever a tool comes up that the last read didn't list.
 */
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
      // A tool that can't be looked up asks, as any other MCP tool does.
      if (!readOnly.has(name)) await reread().catch(() => undefined)

      return readOnly.get(name) ?? false
    },
  }
}

/**
 * Lets through an MCP tool its server marks read-only, which `claude` would
 * ask about like any other (PRD §8), and leaves the rest to `canUseTool`.
 */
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
