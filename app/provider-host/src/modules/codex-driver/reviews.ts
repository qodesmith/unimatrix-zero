import type {GuardianApprovalReviewStatus} from './protocol/v2/GuardianApprovalReviewStatus'
import type {ReplyIds} from './replies'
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

// `aborted` comes with a Stop; a timeout, or a review the turn ends without,
// reads as declined for want of an answer (ADR 0022).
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
  ids: ReplyIds & {subagentId?: string}
  workingCopy: string
}

export function createTurnReviews({ids, workingCopy}: TurnReviewsOptions) {
  const open = new Set<string>()
  const approvedCommands = new Set<string>()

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

      const {reviewId, review, targetItemId, action} = notification.params
      const decision = DECISIONS.get(review.status)

      if (!open.has(reviewId) || decision === undefined) return []

      open.delete(reviewId)

      if (
        decision === 'approved' &&
        targetItemId !== null &&
        actionOf(action, workingCopy).kind === 'command'
      ) {
        approvedCommands.add(targetItemId)
      }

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

    /**
     * Nothing Codex sends tells a command the Reviewer let out of the Sandbox
     * from one it approved inside, so each could have been let out
     * (`codex-auto-review`).
     */
    letOut() {
      return [...approvedCommands]
    },

    ended(stopped: boolean): ReviewEvent[] {
      const unanswered = stopped ? [] : [...open]
      const {treeId, replyId, subagentId} = ids
      open.clear()

      return unanswered.map(reviewId => ({
        treeId,
        replyId,
        subagentId,
        type: 'REVIEW_FINISHED',
        reviewId,
        decision: 'unanswered',
        reason: null,
      }))
    },
  }
}
