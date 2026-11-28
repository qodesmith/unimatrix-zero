import type {ReplyEvent, StreamingReply} from '@uz/contract/turns'

type AdminAskRequested = Extract<ReplyEvent, {type: 'ADMIN_ASK_REQUESTED'}>

type AdminAskResolved = Extract<ReplyEvent, {type: 'ADMIN_ASK_RESOLVED'}>

/** Holds no password: that stays in the card's own field until it is sent. */
export interface AdminAskItem {
  id: string
  command: string
  asksPassword: boolean
  again: boolean
  beforePart: number
  arrivedAt: number
  answer: AdminAskResolved['answer'] | null
}

export type AdminAsksByReply = Record<string, AdminAskItem[]>

function placed(
  event: AdminAskRequested,
  partsSoFar: number,
  now: number
): AdminAskItem {
  return {
    id: event.askId,
    command: event.command,
    asksPassword: event.asksPassword,
    again: event.again ?? false,
    beforePart: partsSoFar,
    arrivedAt: now,
    answer: null,
  }
}

function isOpen(item: AdminAskItem) {
  return item.answer === null
}

function foldItems(
  items: AdminAskItem[],
  event: ReplyEvent,
  partsSoFar: number,
  now: number
): AdminAskItem[] {
  if (event.type === 'ADMIN_ASK_REQUESTED') {
    return [...items, placed(event, partsSoFar, now)]
  }

  if (event.type === 'ADMIN_ASK_RESOLVED') {
    return items.map(item =>
      item.id === event.askId ? {...item, answer: event.answer} : item
    )
  }

  if (event.type === 'RUN_FINISHED' && items.some(isOpen)) {
    return items.filter(item => !isOpen(item))
  }

  return items
}

export function adminAsksAfter(
  asks: AdminAsksByReply,
  event: ReplyEvent,
  partsSoFar: number,
  now: number
): AdminAsksByReply {
  const {replyId} = event

  if (event.type === 'RUN_STARTED' && event.subagentId === undefined) {
    return Object.fromEntries(
      Object.entries(asks).filter(([id]) => id !== replyId)
    )
  }

  const items = asks[replyId] ?? []
  const next = foldItems(items, event, partsSoFar, now)

  return next === items ? asks : {...asks, [replyId]: next}
}

/** A card open here that main no longer lists was answered or dropped meanwhile. */
export function adminAsksFromSnapshot(
  asks: AdminAsksByReply,
  waiting: AdminAskRequested[],
  replies: StreamingReply[],
  now: number
): AdminAsksByReply {
  const listed = new Set(waiting.map(event => event.askId))

  const next: AdminAsksByReply = Object.fromEntries(
    Object.entries(asks).map(([replyId, items]) => [
      replyId,
      items.filter(item => !(isOpen(item) && !listed.has(item.id))),
    ])
  )

  for (const event of waiting) {
    const items = next[event.replyId] ?? []

    if (items.some(item => item.id === event.askId)) continue

    const partsSoFar =
      replies.find(reply => reply.replyId === event.replyId)?.content.length ??
      0

    next[event.replyId] = [...items, placed(event, partsSoFar, now)]
  }

  return next
}
