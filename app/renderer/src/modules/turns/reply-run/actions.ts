import type {ReplyRunEvent} from './machine'
import type {QueryClient} from '@tanstack/react-query'
import type {ModelChoice} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'

import {updateSavedReply} from '../saved-turns'

export interface ReplyRunInput {
  treeId: string
  replyId: string
  send: (event: ReplyRunEvent) => void
}

export async function askToStop({treeId, replyId, send}: ReplyRunInput) {
  const outcome = await bridge().send({type: 'reply.stop', treeId, replyId})

  if (!outcome.ok) send({type: 'stopRefused', error: outcome.error.message})
}

interface RetryInput extends ReplyRunInput {
  queryClient: QueryClient
  /** Retry with: absent, the failed Reply's own Model. */
  model?: ModelChoice
}

/**
 * Main hands back the same Reply id, streaming from nothing on the Model it
 * reran on, which takes the old one's place in the saved Turns.
 */
export async function askToRetry({
  treeId,
  replyId,
  send,
  queryClient,
  model,
}: RetryInput) {
  const outcome = await bridge().send({
    type: 'reply.retry',
    treeId,
    replyId,
    ...(model && {model}),
  })

  if (!outcome.ok) {
    send({type: 'retryRefused', error: outcome.error.message})

    return
  }

  updateSavedReply(queryClient, {treeId, replyId}, () => outcome.value.reply)
  send({type: 'retryAccepted'})
}
