import type {ModelChoice, ProviderId} from '@uz/contract/providers'
import type {Prompt, Reply} from '@uz/contract/turns'

import {expect, it} from 'vitest'

import {
  RE_READ_NOTE_FROM,
  SETUP_TOKENS,
  contextSizeAt,
  forksAt,
  reReadNote,
} from './re-read'
import {indexTurns} from './tree'

const treeId = '01a16096-00ad-7d3b-8205-6b76ddc26ce0'
const createdAt = '2026-10-19T12:00:00.000Z'
const TREE_PROMPT = '019ab3c0-5e1f-7000-8000-000000000001'
const EDITED_PROMPT = '019ab3c0-5e1f-7000-8000-000000000002'

interface Exchange {
  prompt: Prompt
  reply: Reply
}

function exchange(
  parentReplyId: string | null,
  contextSize: number | null,
  provider: ProviderId = 'claude'
): Exchange {
  const prompt: Prompt = {
    id: crypto.randomUUID(),
    treeId,
    parentReplyId,
    text: 'Hi',
    attachments: [],
    userEdits: [],
    createdAt,
  }

  return {
    prompt,
    reply: {
      id: crypto.randomUUID(),
      treeId,
      promptId: prompt.id,
      provider,
      model: provider === 'claude' ? 'haiku' : 'gpt-6-sol',
      status: 'complete',
      content: [],
      contextSize,
      contextWindow: null,
      failure: null,
      compacted: false,
      rebuilt: false,
      systemPromptId: TREE_PROMPT,
      files: [],
      createdAt,
    },
  }
}

const GPT = {provider: 'chatgpt', model: 'gpt-6-sol'} as const
const CLAUDE = {provider: 'claude', model: 'opus'} as const

function claudeReply(contextSize: number) {
  return exchange(null, contextSize).reply
}

function onClaude(size: number) {
  return {provider: 'claude', size} as const
}

it('says how much of the Thread another Provider will re-read, Context size and setup together, in thousands', () => {
  const size = 47_600 - SETUP_TOKENS.chatgpt + SETUP_TOKENS.claude

  expect(
    reReadNote({
      attachedTo: claudeReply(size),
      context: onClaude(size),
      to: GPT,
      systemPromptId: TREE_PROMPT,
      forking: false,
    })
  ).toBe(
    'Switching to ChatGPT will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
})

function chatgptToClaude(threadTokens: number) {
  const size = threadTokens + SETUP_TOKENS.chatgpt

  return reReadNote({
    attachedTo: exchange(null, size, 'chatgpt').reply,
    context: {provider: 'chatgpt', size},
    to: CLAUDE,
    systemPromptId: TREE_PROMPT,
    forking: false,
  })
}

it('swaps the setup the Context size carries for the new Provider’s', () => {
  expect(chatgptToClaude(5000)).toBeNull()
  expect(chatgptToClaude(30_000)).toBe(
    'Switching to Claude will re-read ~40k tokens of this conversation (uses more of your limit).'
  )
})

it('shows from about 20k tokens, setup included, and not below', () => {
  const below =
    RE_READ_NOTE_FROM - SETUP_TOKENS.chatgpt + SETUP_TOKENS.claude - 1

  const from = below + 1

  expect(
    reReadNote({
      attachedTo: claudeReply(below),
      context: onClaude(below),
      to: GPT,
      systemPromptId: TREE_PROMPT,
      forking: false,
    })
  ).toBeNull()
  expect(
    reReadNote({
      attachedTo: claudeReply(from),
      context: onClaude(from),
      to: GPT,
      systemPromptId: TREE_PROMPT,
      forking: false,
    })
  ).not.toBeNull()
})

it('says nothing on the Thread’s own Provider and System prompt, at the root, or with no Context size to go by', () => {
  const reply = claudeReply(100_000)
  const context = onClaude(100_000)
  const unchanged = {systemPromptId: TREE_PROMPT, forking: false}

  expect(
    reReadNote({attachedTo: reply, context, to: CLAUDE, ...unchanged})
  ).toBeNull()
  expect(
    reReadNote({attachedTo: null, context, to: GPT, ...unchanged})
  ).toBeNull()
  expect(
    reReadNote({attachedTo: reply, context: null, to: GPT, ...unchanged})
  ).toBeNull()
  expect(
    reReadNote({attachedTo: reply, context, to: null, ...unchanged})
  ).toBeNull()
})

it('says how much of the Thread a changed System prompt will re-read, the Context size alone on the same Provider', () => {
  expect(
    reReadNote({
      attachedTo: claudeReply(47_600),
      context: onClaude(47_600),
      to: CLAUDE,
      systemPromptId: EDITED_PROMPT,
      forking: false,
    })
  ).toBe(
    'The new System prompt will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
})

function onEdited(size: number) {
  return reReadNote({
    attachedTo: claudeReply(size),
    context: onClaude(size),
    to: CLAUDE,
    systemPromptId: EDITED_PROMPT,
    forking: false,
  })
}

it('shows the changed System prompt’s note from about 20k tokens, and not below', () => {
  expect(onEdited(RE_READ_NOTE_FROM - 1)).toBeNull()
  expect(onEdited(RE_READ_NOTE_FROM)).not.toBeNull()
})

it('names the switch of Provider when the System prompt changed too', () => {
  const size = 47_600 - SETUP_TOKENS.chatgpt + SETUP_TOKENS.claude

  expect(
    reReadNote({
      attachedTo: claudeReply(size),
      context: onClaude(size),
      to: GPT,
      systemPromptId: EDITED_PROMPT,
      forking: false,
    })
  ).toBe(
    'Switching to ChatGPT will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
})

it('takes the Context size of the nearest Reply above that has one, with that Reply’s Provider', () => {
  const root = exchange(null, 30_000)
  const middle = exchange(root.reply.id, 45_000, 'chatgpt')
  const stopped = exchange(middle.reply.id, null)

  const index = indexTurns({
    prompts: [root.prompt, middle.prompt, stopped.prompt],
    replies: [root.reply, middle.reply, stopped.reply],
  })

  expect(contextSizeAt(index, stopped.reply)).toEqual({
    provider: 'chatgpt',
    size: 45_000,
  })
  expect(contextSizeAt(index, root.reply)).toEqual(onClaude(30_000))
  expect(contextSizeAt(index, null)).toBeNull()
})

it('has no Context size when no Reply on the Thread has one', () => {
  const root = exchange(null, null)
  const index = indexTurns({prompts: [root.prompt], replies: [root.reply]})

  expect(contextSizeAt(index, root.reply)).toBeNull()
})

function forkAt(size: number, child: Reply['status'] | 'none') {
  const parent = exchange(null, size)
  const answered = exchange(parent.reply.id, null)

  const children =
    child === 'none'
      ? []
      : [{...answered, reply: {...answered.reply, status: child}}]

  const index = indexTurns({
    prompts: [parent.prompt, ...children.map(({prompt}) => prompt)],
    replies: [parent.reply, ...children.map(({reply}) => reply)],
  })

  return {index, reply: parent.reply}
}

function branching(
  size: number,
  child: Reply['status'] | 'none' = 'complete',
  to: ModelChoice = CLAUDE
) {
  const {index, reply} = forkAt(size, child)

  return reReadNote({
    attachedTo: reply,
    context: onClaude(size),
    to,
    systemPromptId: TREE_PROMPT,
    forking: forksAt(index, reply),
  })
}

it('says how much of the Thread branching into a new Working copy will re-read, from about 20k tokens and not below', () => {
  expect(branching(47_600)).toBe(
    'Branching here will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
  expect(branching(RE_READ_NOTE_FROM)).toBe(
    'Branching here will re-read ~20k tokens of this conversation (uses more of your limit).'
  )
  expect(branching(RE_READ_NOTE_FROM - 1)).toBeNull()
})

it('says nothing about branching from a Reply with no answer yet, or whose only answer failed', () => {
  expect(branching(47_600, 'none')).toBeNull()
  expect(branching(47_600, 'failed')).toBeNull()
})

it('names the switch of Provider when branching too', () => {
  const size = 47_600 - SETUP_TOKENS.chatgpt + SETUP_TOKENS.claude

  expect(branching(size, 'complete', GPT)).toBe(
    'Switching to ChatGPT will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
})

it('names the new System prompt when branching too', () => {
  const {index, reply} = forkAt(47_600, 'complete')

  expect(
    reReadNote({
      attachedTo: reply,
      context: onClaude(47_600),
      to: CLAUDE,
      systemPromptId: EDITED_PROMPT,
      forking: forksAt(index, reply),
    })
  ).toBe(
    'The new System prompt will re-read ~48k tokens of this conversation (uses more of your limit).'
  )
})
