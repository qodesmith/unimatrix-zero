import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {expect, it} from 'vitest'

import {subagentOptions} from './subagent-options'

async function decided(toolInput: {
  description: string
  prompt: string
  subagent_type?: string
  isolation?: string
}) {
  const {hooks} = subagentOptions({tools: DEFAULT_TREE_TOOLS, systemPrompt: ''})
  const [hook] = hooks.flatMap(matcher => matcher.hooks)

  if (!hook) throw new Error('No hook on Agent calls')

  return hook(
    {
      hook_event_name: 'PreToolUse',
      session_id: 's1',
      transcript_path: '/t.jsonl',
      cwd: '/tree',
      tool_name: 'Agent',
      tool_input: toolInput,
      tool_use_id: 'toolu_1',
    },
    'toolu_1',
    {signal: new AbortController().signal}
  )
}

function refused(because: string) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining(because),
    },
  }
}

const task = {
  description: 'Echo',
  prompt: 'Run `echo hi`.',
  subagent_type: 'general',
}

it('refuses a Subagent asked to run in a worktree or in the cloud, telling the Model why, and leaves the app’s own to claude', async () => {
  for (const isolation of ['worktree', 'remote']) {
    expect(await decided({...task, isolation})).toEqual(
      refused('without isolation')
    )
  }

  expect(await decided(task)).toEqual({})
})

it('refuses a Subagent of any type but the app’s own, such as claude’s `fork`, telling the Model which to use', async () => {
  const {subagent_type: _, ...untyped} = task

  expect(await decided({...task, subagent_type: 'fork'})).toEqual(
    refused('subagent_type "general"')
  )
  expect(await decided(untyped)).toEqual(refused('subagent_type "general"'))
})

it('turns off claude’s `fork` type in claude’s environment with Subagents on, and leaves the environment alone with them off', () => {
  const on = subagentOptions({tools: DEFAULT_TREE_TOOLS, systemPrompt: ''})

  const off = subagentOptions({
    tools: {...DEFAULT_TREE_TOOLS, subagents: false},
    systemPrompt: '',
  })

  expect(on.env).toMatchObject({CLAUDE_CODE_FORK_SUBAGENT: '0'})
  expect(off.env).not.toHaveProperty('CLAUDE_CODE_FORK_SUBAGENT')
})
