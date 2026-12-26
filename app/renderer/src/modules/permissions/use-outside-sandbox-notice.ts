import type {AppEvent} from '@uz/contract/events'

import {bridge} from '#modules/bridge/main'
import {useReadLayout, useUpdateLayout} from '#modules/layout/main'
import {useEffect, useEffectEvent, useState} from 'react'

import {outsideSandboxNoticeFor} from './outside-sandbox-words'

type OutsideSandboxBlocked = Extract<
  AppEvent,
  {type: 'OUTSIDE_SANDBOX_BLOCKED'}
>

export function useOutsideSandboxNotice() {
  const [body, setBody] = useState<string | null>(null)
  const readLayout = useReadLayout()
  const update = useUpdateLayout()

  const blocked = useEffectEvent(
    ({provider, emptyDrives}: OutsideSandboxBlocked) => {
      const told = outsideSandboxNoticeFor(
        provider,
        emptyDrives,
        readLayout().outsideSandboxNoticeShownFor
      )

      if (told === null) return

      setBody(told.body)
      void update({outsideSandboxNoticeShownFor: told.toldFor})
    }
  )

  useEffect(
    () =>
      bridge().subscribe(event => {
        if (event.type === 'OUTSIDE_SANDBOX_BLOCKED') blocked(event)
      }),
    []
  )

  return {body, close: () => setBody(null)}
}
