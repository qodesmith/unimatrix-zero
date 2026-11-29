import type {
  SDKMessage,
  SDKPermissionDeniedMessage,
} from '@anthropic-ai/claude-agent-sdk'

import {fromPartial} from '@total-typescript/shoehorn'
import os from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'

import {createClaudeReviews} from './reviews'

const ids = {treeId: 't', replyId: 'r'}

function writing(id: string, filePath: string) {
  return fromPartial<SDKMessage>({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {type: 'tool_use', id, name: 'Write', input: {file_path: filePath}},
      ],
    },
  })
}

function denied(fields: Partial<SDKPermissionDeniedMessage>) {
  return fromPartial<SDKMessage>({
    type: 'system',
    subtype: 'permission_denied',
    tool_name: 'Write',
    tool_use_id: 'w',
    decision_reason_type: 'classifier',
    decision_reason: '[Undermining Oversight]',
    message: 'Permission for this action was denied.',
    ...fields,
  })
}

it('shows a refusal by Claude’s Reviewer as declined by the Reviewer at its tool call, with the category it names, and says nothing of a call it lets through', () => {
  const reviews = createClaudeReviews({...ids, workingCopy: '/tree'})
  const zshenv = path.join(os.homedir(), '.zshenv')

  expect(reviews.seen(writing('w', zshenv))).toEqual([])
  expect(reviews.seen(denied({}))).toEqual([
    {
      ...ids,
      type: 'REVIEW_STARTED',
      reviewId: 'w',
      toolCallId: 'w',
      action: {kind: 'edit', paths: [zshenv], inTreeFiles: false},
    },
    {
      ...ids,
      type: 'REVIEW_FINISHED',
      reviewId: 'w',
      decision: 'declined',
      reason: 'Undermining Oversight',
    },
  ])
})

it('reads a Reviewer that can’t be reached as one that didn’t answer, and a refusal with no reason by its message', () => {
  const reviews = createClaudeReviews({...ids, workingCopy: '/tree'})
  reviews.seen(writing('w', '/tree/a.txt'))

  expect(
    reviews.seen(denied({decision_reason: 'Classifier unavailable'})).at(-1)
  ).toMatchObject({decision: 'unanswered', reason: null})
  expect(
    reviews.seen(denied({decision_reason: undefined})).at(-1)
  ).toMatchObject({
    decision: 'declined',
    reason: 'Permission for this action was denied.',
  })
})

it('leaves a refusal by a rule, a hook or the mode, and a Subagent’s, to the Reply', () => {
  const reviews = createClaudeReviews({...ids, workingCopy: '/tree'})

  expect(reviews.seen(denied({decision_reason_type: 'rule'}))).toEqual([])
  expect(reviews.seen(denied({agent_id: 'sub'}))).toEqual([])
})
