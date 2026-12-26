import type {ReplyStore} from './live-replies'
import type {Reply, ReplyStatus, SubagentSteps} from '@uz/contract/turns'

import {useSelector} from '@tanstack/react-store'
import {createContext, use, useMemo} from 'react'

import {withProgress} from './saved-turns'

export const ReplyStoreContext = createContext<ReplyStore | null>(null)

export function useReplyStore() {
  const store = use(ReplyStoreContext)

  if (!store)
    throw new Error('The live Reply hooks need <LiveReplies> above them')

  return store
}

/** Streamed in this window, else saved. */
export function useReply(reply: Reply): Reply
export function useReply(reply: Reply | null): Reply | null
export function useReply(reply: Reply | null) {
  const live = useSelector(useReplyStore(), state =>
    reply === null ? undefined : state.replies[reply.id]
  )

  return useMemo(
    () => (reply && live ? withProgress(reply, live) : reply),
    [reply, live]
  )
}

/** Apart from `useReply`, whose Reply is a new object at every word. */
export function useReplyStatus(reply: Reply): ReplyStatus
export function useReplyStatus(reply: Reply | null): ReplyStatus | null
export function useReplyStatus(reply: Reply | null) {
  const live = useSelector(useReplyStore(), state =>
    reply === null ? undefined : state.replies[reply.id]?.status
  )

  return live ?? reply?.status ?? null
}

export function useTreeStreaming(treeId: string) {
  return useSelector(useReplyStore(), state =>
    Object.values(state.replies).some(reply => reply.treeId === treeId)
  )
}

const NO_BLOCKS: never[] = []

export function useThinking(replyId: string) {
  return useSelector(
    useReplyStore(),
    state => state.thinking[replyId] ?? NO_BLOCKS
  )
}

export function useWaiting(replyId: string) {
  return useSelector(useReplyStore(), state => state.waiting[replyId])
}

const NO_APPROVALS: never[] = []

export function useApprovals(replyId: string) {
  return useSelector(
    useReplyStore(),
    state => state.approvals[replyId] ?? NO_APPROVALS
  )
}

const NO_ADMIN_ASKS: never[] = []

export function useAdminAsks(replyId: string) {
  return useSelector(
    useReplyStore(),
    state => state.adminAsks[replyId] ?? NO_ADMIN_ASKS
  )
}

const NO_STEPS = {}

/** A stored Reply has none: only this window's stream does. */
export function useSubagentSteps(replyId: string): SubagentSteps {
  return useSelector(
    useReplyStore(),
    state => state.subagentSteps[replyId] ?? NO_STEPS
  )
}

export function useAwaitingAnswer(replyId: string) {
  return useSelector(
    useReplyStore(),
    state =>
      (state.approvals[replyId] ?? []).some(
        item => item.kind === 'card' && item.answer === null
      ) || (state.adminAsks[replyId] ?? []).some(ask => ask.answer === null)
  )
}
