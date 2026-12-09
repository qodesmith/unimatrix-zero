import {useCallback, useState} from 'react'

/** Which Replies show their Subagents block open in chat mode. */
export function useOpenSubagents(openChat: (replyId: string) => void) {
  const [subagentsOpenReplyIds, setSubagentsOpenReplyIds] = useState<
    ReadonlySet<string>
  >(() => new Set())

  const setSubagentsOpen = useCallback((replyId: string, open: boolean) => {
    setSubagentsOpenReplyIds(current => {
      if (current.has(replyId) === open) return current

      const next = new Set(current)

      if (open) next.add(replyId)
      else next.delete(replyId)

      return next
    })
  }, [])

  const openSubagents = useCallback(
    (replyId: string) => {
      setSubagentsOpen(replyId, true)
      openChat(replyId)
    },
    [setSubagentsOpen, openChat]
  )

  return {subagentsOpenReplyIds, setSubagentsOpen, openSubagents}
}
