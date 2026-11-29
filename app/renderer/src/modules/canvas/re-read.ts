import type {TreeIndex} from './tree'
import type {ModelChoice, ProviderId} from '@uz/contract/providers'
import type {Reply} from '@uz/contract/turns'

import {PROVIDER_NAMES} from '@uz/contract/providers'

import {branchesOf, previousReply} from './tree'

export const RE_READ_NOTE_FROM = 20_000

/**
 * Tokens of the vendor program's own instructions a new session carries before
 * the Thread, measured from a first Reply to a one-line Prompt, rounded up.
 */
export const SETUP_TOKENS: Record<ProviderId, number> = {
  claude: 10_000,
  chatgpt: 13_000,
}

export interface MeasuredContext {
  provider: ProviderId
  size: number
}

export function contextSizeAt(
  index: TreeIndex,
  reply: Reply | null
): MeasuredContext | null {
  let current = reply

  while (current) {
    if (current.contextSize !== null) {
      return {provider: current.provider, size: current.contextSize}
    }

    current = previousReply(index, current)
  }

  return null
}

/**
 * A Prompt sent here makes a Fork with its own new Working copy, unless every
 * answer already here failed: sending then replaces them in their folder.
 */
export function forksAt(index: TreeIndex, reply: Reply | null) {
  if (!reply) return false

  return branchesOf(index, reply.id).some(
    prompt => index.replyByPrompt.get(prompt.id)?.status !== 'failed'
  )
}

interface ReReadInput {
  attachedTo: Reply | null
  context: MeasuredContext | null
  to: ModelChoice | null
  systemPromptId: string
  forking: boolean
}

/**
 * What the Input says before a Prompt that re-reads the Thread cold, or null:
 * a Thread going to another Provider, under another System prompt, or into a
 * Fork's new Working copy rebuilds its session from the Thread. The note names
 * the first of those causes.
 */
export function reReadNote({
  attachedTo,
  context,
  to,
  systemPromptId,
  forking,
}: ReReadInput) {
  if (!attachedTo || !to || !context) return null

  const switching = to.provider !== attachedTo.provider
  const newSystemPrompt = systemPromptId !== attachedTo.systemPromptId

  if (!switching && !newSystemPrompt && !forking) return null

  const tokens =
    context.size - SETUP_TOKENS[context.provider] + SETUP_TOKENS[to.provider]

  if (tokens < RE_READ_NOTE_FROM) return null

  const thousands = Math.round(tokens / 1000)

  const cause = switching
    ? `Switching to ${PROVIDER_NAMES[to.provider]}`
    : newSystemPrompt
      ? 'The new System prompt'
      : 'Branching here'

  return `${cause} will re-read ~${thousands}k tokens of this conversation (uses more of your limit).`
}
