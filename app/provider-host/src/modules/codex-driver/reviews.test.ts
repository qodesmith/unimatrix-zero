import type {ReviewAction} from './wire'

import {expect, it} from 'vitest'

import {createTurnReviews} from './reviews'
import {NotificationSchema} from './wire'

const TREE = '/trees/one'
const IDS = {treeId: 'tree-1', replyId: 'reply-1'}
const REVIEW_ID = 'review-1'
const TARGET = 'exec-1'
const RATIONALE = 'The user asked for this single local file.'

const COMMAND = {
  type: 'command',
  source: 'unifiedExec',
  command: "/bin/zsh -lc 'sh register.sh'",
  cwd: TREE,
}

// As Codex 0.163.0 sent them, `[dep:codex-auto-review]`.
function started(
  action: ReviewAction = COMMAND,
  targetItemId: string | null = TARGET
) {
  return NotificationSchema.parse({
    method: 'item/autoApprovalReview/started',
    params: {
      threadId: 'thread-1',
      turnId: 'turn-1',
      startedAtMs: 1,
      reviewId: REVIEW_ID,
      targetItemId,
      review: {
        status: 'inProgress',
        riskLevel: null,
        userAuthorization: null,
        rationale: null,
      },
      action,
    },
  })
}

function completed(status: string, reviewId = REVIEW_ID) {
  return NotificationSchema.parse({
    method: 'item/autoApprovalReview/completed',
    params: {
      threadId: 'thread-1',
      turnId: 'turn-1',
      startedAtMs: 1,
      completedAtMs: 2,
      reviewId,
      targetItemId: TARGET,
      decisionSource: 'agent',
      review: {
        status,
        riskLevel: 'low',
        userAuthorization: 'high',
        rationale: RATIONALE,
      },
      action: COMMAND,
    },
  })
}

function finished(decision: string, reason: string | null) {
  return {
    ...IDS,
    type: 'REVIEW_FINISHED',
    reviewId: REVIEW_ID,
    decision,
    reason,
  }
}

it('starts a review at its tool call, with the command it reviews out of its shell', () => {
  const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})

  expect(reviews.seen(started())).toEqual([
    {
      ...IDS,
      type: 'REVIEW_STARTED',
      reviewId: REVIEW_ID,
      toolCallId: TARGET,
      action: {kind: 'command', command: 'sh register.sh'},
    },
  ])
})

it.each([
  [
    'an edit in the Tree’s files',
    {type: 'applyPatch', cwd: TREE, files: [`${TREE}/notes.txt`]},
    {kind: 'edit', paths: [`${TREE}/notes.txt`], inTreeFiles: true},
  ],
  [
    'an edit with a file outside the Tree’s folder',
    {type: 'applyPatch', cwd: TREE, files: [`${TREE}/a.txt`, '/etc/hosts']},
    {kind: 'edit', paths: [`${TREE}/a.txt`, '/etc/hosts'], inTreeFiles: false},
  ],
  [
    'a program run with its arguments',
    {
      type: 'execve',
      source: 'shell',
      program: '/bin/rm',
      argv: ['rm', '-rf', 'build'],
      cwd: TREE,
    },
    {kind: 'command', command: 'rm -rf build'},
  ],
  [
    'an MCP tool',
    {
      type: 'mcpToolCall',
      server: 'docs',
      toolName: 'search',
      connectorId: null,
      connectorName: null,
      toolTitle: null,
    },
    {kind: 'mcp-tool', server: 'docs', tool: 'search'},
  ],
  [
    'an action this Codex doesn’t name',
    {type: 'somethingNew', detail: 1},
    {kind: 'tool', name: 'somethingNew'},
  ],
])('shows the review of %s', (_, action, shown) => {
  const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})

  expect(reviews.seen(started(action))).toMatchObject([{action: shown}])
})

it('shows a review of a connection, which has no tool call, as its host', () => {
  const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})

  const [event] = reviews.seen(
    started(
      {
        type: 'networkAccess',
        target: 'https://example.com:443',
        host: 'example.com',
        protocol: 'https',
        port: 443,
      },
      null
    )
  )

  expect(event).toEqual({
    ...IDS,
    type: 'REVIEW_STARTED',
    reviewId: REVIEW_ID,
    action: {kind: 'host', host: 'example.com', fromCommand: true},
  })
})

it.each([
  ['approved', finished('approved', RATIONALE)],
  ['denied', finished('declined', RATIONALE)],
  ['timedOut', finished('unanswered', null)],
])(
  'finishes a review Codex says is %s, once, and nothing at the end of its turn',
  (status, shown) => {
    const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})
    reviews.seen(started())

    expect(reviews.seen(completed(status))).toEqual([shown])
    expect(reviews.seen(completed(status))).toEqual([])
    expect(reviews.ended(false)).toEqual([])
  }
)

it('finishes nothing for a review it never saw start', () => {
  const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})

  expect(reviews.seen(completed('approved', 'review-2'))).toEqual([])
  expect(reviews.ended(false)).toEqual([])
})

it.each(['aborted', 'somethingNew'])(
  'leaves a review open when Codex says it is %s, and finishes it as unanswered once its turn completes',
  status => {
    const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})
    reviews.seen(started())

    expect(reviews.seen(completed(status))).toEqual([])
    expect(reviews.ended(false)).toEqual([finished('unanswered', null)])
  }
)

it('drops a review still open when its turn is stopped', () => {
  const reviews = createTurnReviews({ids: IDS, workingCopy: TREE})
  reviews.seen(started())
  reviews.seen(completed('aborted'))

  expect(reviews.ended(true)).toEqual([])
})
