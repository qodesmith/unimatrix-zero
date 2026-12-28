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

export function useAnyReplyStreaming() {
  return useSelector(
    useReplyStore(),
    state => Object.keys(state.replies).length > 0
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
