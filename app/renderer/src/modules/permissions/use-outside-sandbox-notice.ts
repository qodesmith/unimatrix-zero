import type {AppEvent} from '@uz/contract/events'

import {bridge} from '#modules/bridge/main'
import {useLayout, useUpdateLayout} from '#modules/layout/main'
import {useEffect, useEffectEvent, useState} from 'react'

import {outsideSandboxNoticeFor} from './outside-sandbox-words'

type OutsideSandboxBlocked = Extract<
  AppEvent,
  {type: 'OUTSIDE_SANDBOX_BLOCKED'}
>

/**
 * Told once for each Provider, the first time an empty drive keeps a command
 * the user let out of the Sandbox from running (ADR 0018).
 */
export function useOutsideSandboxNotice() {
  const [body, setBody] = useState<string | null>(null)
  const {outsideSandboxNoticeShownFor} = useLayout()
  const update = useUpdateLayout()

  const blocked = useEffectEvent(
    ({provider, emptyDrives}: OutsideSandboxBlocked) => {
      const told = outsideSandboxNoticeFor(
        provider,
        emptyDrives,
        outsideSandboxNoticeShownFor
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
