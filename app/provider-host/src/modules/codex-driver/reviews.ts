import type {GuardianApprovalReviewStatus} from './protocol/v2/GuardianApprovalReviewStatus'
import type {Notification, ReviewAction} from './wire'
import type {ApprovalAction} from '@uz/contract/permissions'
import type {ReplyEvent} from '@uz/contract/turns'

import {isInTreeFolder} from '#modules/tree-folder/main'

import {unwrapped} from './asking'

type ReviewEvent = Extract<
  ReplyEvent,
  {type: 'REVIEW_STARTED' | 'REVIEW_FINISHED'}
>

type Decision = Extract<ReviewEvent, {type: 'REVIEW_FINISHED'}>['decision']

/**
 * `aborted` comes with a Stop; a timeout, or a review the turn ends without,
 * reads as declined for want of an answer (ADR 0022).
 */
const DECISIONS = new Map<string, Decision>([
  ['approved', 'approved'],
  ['denied', 'declined'],
  ['timedOut', 'unanswered'],
] satisfies [GuardianApprovalReviewStatus, Decision][])

function actionOf(action: ReviewAction, treeFolder: string): ApprovalAction {
  if ('command' in action && typeof action.command === 'string') {
    return {kind: 'command', command: unwrapped(action.command)}
  }

  if ('argv' in action && Array.isArray(action.argv)) {
    return {kind: 'command', command: action.argv.join(' ')}
  }

  if ('files' in action && Array.isArray(action.files)) {
    const [first, ...rest] = action.files

    if (first !== undefined) {
      return {
        kind: 'edit',
        paths: [first, ...rest],
        inTreeFiles: action.files.every(file =>
          isInTreeFolder(treeFolder, file)
        ),
      }
    }
  }

  if ('host' in action && typeof action.host === 'string' && action.host) {
    return {kind: 'host', host: action.host, fromCommand: true}
  }

  if ('toolName' in action && 'server' in action) {
    return {
      kind: 'mcp-tool',
      server: String(action.server),
      tool: String(action.toolName),
    }
  }

  return {kind: 'tool', name: action.type}
}

interface TurnReviewsOptions {
  ids: {treeId: string; replyId: string}
  treeFolder: string
}

/** Codex's Reviewer, under Auto, as the Reply's review events. */
export function createTurnReviews({ids, treeFolder}: TurnReviewsOptions) {
  const open = new Set<string>()

  return {
    seen(notification: Notification): ReviewEvent[] {
      if (notification.method === 'item/autoApprovalReview/started') {
        const {reviewId, targetItemId, action} = notification.params
        open.add(reviewId)

        return [
          {
            ...ids,
            type: 'REVIEW_STARTED',
            reviewId,
            ...(targetItemId === null ? {} : {toolCallId: targetItemId}),
            action: actionOf(action, treeFolder),
          },
        ]
      }

      if (notification.method !== 'item/autoApprovalReview/completed') {
        return []
      }

      const {reviewId, review} = notification.params
      const decision = DECISIONS.get(review.status)

      if (!open.has(reviewId) || decision === undefined) return []

      open.delete(reviewId)

      return [
        {
          ...ids,
          type: 'REVIEW_FINISHED',
          reviewId,
          decision,
          reason: decision === 'unanswered' ? null : review.rationale,
        },
      ]
    },

    /** A stopped turn's open reviews are dropped with the rest of its cards. */
    ended(stopped: boolean): ReviewEvent[] {
      const unanswered = stopped ? [] : [...open]
      open.clear()

      return unanswered.map(reviewId => ({
        ...ids,
        type: 'REVIEW_FINISHED',
        reviewId,
        decision: 'unanswered',
        reason: null,
      }))
    },
  }
}
