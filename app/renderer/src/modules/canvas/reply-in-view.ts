import type {Reply} from '@uz/contract/turns'

export function replyInView(
  chatOpen: boolean,
  chatEnd: Reply | null,
  activeReplyId: string | null
) {
  return chatOpen && chatEnd ? chatEnd.id : activeReplyId
}
