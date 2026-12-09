import type {HookCallbackMatcher, Options} from '@anthropic-ai/claude-agent-sdk'
import type {ReplyRequest} from '@uz/contract/host'

import {z} from 'zod'

/** The one Subagent the AI can start: `claude`'s own types are turned off. */
const SUBAGENT_TYPE = 'general'

const DESCRIPTION =
  'A helper that does one part of the task on its own. When several Subagents change files at the same time, give each one its own files.'

const SUBAGENT_SECTION = `# Your part

You are doing one part of a larger task. Change only the files your task names: others may be working in the same folder at the same time. End with a short report of what you did and found, since that report is all the main AI sees.`

/** A worktree or a cloud run would go on outside the Reply and its folder. */
const NO_ISOLATION =
  'Subagents here work in this folder only. Start this one again without isolation.'

/**
 * The hook answers before `claude` looks the type up, so this refuses `fork`
 * even with `CLAUDE_CODE_FORK_SUBAGENT=0`, and a call with no type.
 */
const ONLY_GENERAL = `The only Subagent type here is "${SUBAGENT_TYPE}". Start this one again with subagent_type "${SUBAGENT_TYPE}".`

const AgentCallSchema = z.looseObject({
  tool_input: z.looseObject({
    isolation: z.unknown().optional(),
    subagent_type: z.unknown().optional(),
  }),
})

function refusal(call: z.infer<typeof AgentCallSchema>['tool_input']) {
  if (call.isolation !== undefined) return NO_ISOLATION

  return call.subagent_type === SUBAGENT_TYPE ? null : ONLY_GENERAL
}

function agentCallsChecked(): HookCallbackMatcher {
  return {
    matcher: 'Agent',
    hooks: [
      async input => {
        const reason = refusal(AgentCallSchema.parse(input).tool_input)

        return reason === null
          ? {}
          : {
              hookSpecificOutput: {
                hookEventName: 'PreToolUse',
                permissionDecision: 'deny',
                permissionDecisionReason: reason,
              },
            }
      },
    ],
  }
}

/** A Subagent never sees the Thread, so it gets no label explanation. */
function subagentPrompt(systemPrompt: string) {
  return systemPrompt === ''
    ? SUBAGENT_SECTION
    : `${systemPrompt}\n\n${SUBAGENT_SECTION}`
}

interface SubagentOptions {
  tools: string[]
  env: Record<string, string>
  hooks: HookCallbackMatcher[]
  options: Pick<Options, 'agents' | 'disallowedTools' | 'forwardSubagentText'>
}

/**
 * In the foreground only, so a Reply ends once every Subagent has, and Stop
 * reaches them all.
 */
export function subagentOptions({
  tools,
  systemPrompt,
}: Pick<ReplyRequest, 'tools' | 'systemPrompt'>): SubagentOptions {
  if (!tools.subagents) {
    return {
      tools: [],
      env: {},
      hooks: [],
      options: {disallowedTools: ['Agent']},
    }
  }

  return {
    tools: ['Agent'],
    env: {
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
      CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1',
      CLAUDE_CODE_FORK_SUBAGENT: '0',
    },
    hooks: [agentCallsChecked()],
    options: {
      agents: {
        [SUBAGENT_TYPE]: {
          description: DESCRIPTION,
          prompt: subagentPrompt(systemPrompt),
        },
      },
      // Else a Subagent's messages show only its tool calls.
      forwardSubagentText: true,
    },
  }
}
