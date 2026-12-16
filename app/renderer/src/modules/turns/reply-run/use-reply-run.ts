import type {ReplyStore} from '../live-replies'
import type {ReplyRunInput} from './actions'
import type {ReplyRunEvent} from './machine'
import type {QueryClient} from '@tanstack/react-query'
import type {ModelChoice} from '@uz/contract/providers'

import {useQueryClient} from '@tanstack/react-query'
import {useSelector} from '@tanstack/react-store'
import {useCallback} from 'react'

import {withRun} from '../live-replies'
import {useReplyStore} from '../use-live-reply'
import {askToRetry, askToStop} from './actions'
import {initialReplyRun, replyRunTransition} from './machine'

function sendRun(store: ReplyStore, replyId: string, event: ReplyRunEvent) {
  const before = store.state.runs[replyId] ?? initialReplyRun
  const after = replyRunTransition(before, event)

  if (after === before) return false

  store.setState(state => ({
    ...state,
    runs: withRun(state.runs, replyId, after),
  }))

  return true
}

/** Takes null so a caller's hooks stay in order. */
export function useReplyRun(treeId: string, replyId: string | null) {
  const store = useReplyStore()
  const queryClient = useQueryClient()

  const state = useSelector(store, ({runs}) =>
    replyId === null ? initialReplyRun : (runs[replyId] ?? initialReplyRun)
  )

  const ask = useCallback(
    (
      asked: ReplyRunEvent,
      effect: (
        input: ReplyRunInput & {queryClient: QueryClient}
      ) => Promise<void>
    ) => {
      if (replyId === null) return

      const id = replyId

      function send(event: ReplyRunEvent) {
        return sendRun(store, id, event)
      }

      if (send(asked)) void effect({treeId, replyId: id, send, queryClient})
    },
    [store, queryClient, treeId, replyId]
  )

  const stop = useCallback(() => ask({type: 'stopAsked'}, askToStop), [ask])

  /** Retry with: a Model to rerun on, often on the other Provider. */
  const retry = useCallback(
    (model?: ModelChoice) =>
      ask({type: 'retryAsked'}, async input => askToRetry({...input, model})),
    [ask]
  )

  return {state, stop, retry}
}
