import type {GuardianApprovalReviewStatus} from './protocol/v2/GuardianApprovalReviewStatus'
import type {Notification, ReviewAction} from './wire'
import type {ApprovalAction} from '@uz/contract/permissions'
import type {ReplyEvent} from '@uz/contract/turns'

import {isInWorkingCopy} from '#modules/tree-folder/main'
import {z} from 'zod'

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

const CommandSchema = z.looseObject({command: z.string()})

const ExecveSchema = z.looseObject({argv: z.array(z.string())})

const PatchSchema = z.looseObject({files: z.tuple([z.string()], z.string())})

const NetworkSchema = z.looseObject({host: z.string().min(1)})

const McpToolSchema = z.looseObject({server: z.string(), toolName: z.string()})

/** The payload is UNSTABLE, so an action is read by the fields it carries. */
function actionOf(action: ReviewAction, workingCopy: string): ApprovalAction {
  const command = CommandSchema.safeParse(action)

  if (command.success) {
    return {kind: 'command', command: unwrapped(command.data.command)}
  }

  const execve = ExecveSchema.safeParse(action)

  if (execve.success) {
    return {kind: 'command', command: execve.data.argv.join(' ')}
  }

  const patch = PatchSchema.safeParse(action)

  if (patch.success) {
    return {
      kind: 'edit',
      paths: patch.data.files,
      inTreeFiles: patch.data.files.every(file =>
        isInWorkingCopy(workingCopy, file)
      ),
    }
  }

  const network = NetworkSchema.safeParse(action)

  if (network.success) {
    return {kind: 'host', host: network.data.host, fromCommand: true}
  }

  const mcp = McpToolSchema.safeParse(action)

  if (mcp.success) {
    return {kind: 'mcp-tool', server: mcp.data.server, tool: mcp.data.toolName}
  }

  return {kind: 'tool', name: action.type}
}

interface TurnReviewsOptions {
  ids: {treeId: string; replyId: string}
  workingCopy: string
}

/** Codex's Reviewer, under Auto, as the Reply's review events. */
export function createTurnReviews({ids, workingCopy}: TurnReviewsOptions) {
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
            action: actionOf(action, workingCopy),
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
        treeId: ids.treeId,
        replyId: ids.replyId,
        type: 'REVIEW_FINISHED',
        reviewId,
        decision: 'unanswered',
        reason: null,
      }))
    },
  }
}
