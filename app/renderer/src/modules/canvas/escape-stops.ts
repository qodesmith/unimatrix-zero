import type {TreeIndex} from './tree'
import type {Reply} from '@uz/contract/turns'

import {useSettings} from '#modules/settings/main'
import {useReplyRun, useReplyStatus} from '#modules/turns/main'
import {useEffect} from 'react'

import {escapeTakenElsewhere} from './dialog-open'
import {replyInView} from './reply-in-view'

interface EscapeStops {
  treeId: string
  index: TreeIndex
  activeReplyId: string | null
  chatOpen: boolean
  chatEnd: Reply | null
}

/**
 * Captures Esc before the slideout closes on it. Says whether Esc would stop a
 * Reply now.
 */
export function useEscapeStops({
  treeId,
  index,
  activeReplyId,
  chatOpen,
  chatEnd,
}: EscapeStops) {
  const replyId = replyInView(chatOpen, chatEnd, activeReplyId)

  const status = useReplyStatus(
    replyId === null ? null : (index.replyById.get(replyId) ?? null)
  )

  const streaming = status === 'streaming' ? replyId : null
  const {stop} = useReplyRun(treeId, streaming)
  const escStopsReply = useSettings(settings => settings.escStopsReply)
  const armed = streaming !== null && escStopsReply

  useEffect(() => {
    if (!armed) return undefined

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || escapeTakenElsewhere(event)) return

      event.preventDefault()
      stop()
    }

    globalThis.addEventListener('keydown', onKeyDown, true)

    return () => globalThis.removeEventListener('keydown', onKeyDown, true)
  }, [armed, stop])

  return armed
}
