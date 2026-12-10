import type {Unsandboxed} from '#modules/connections/main'
import type {AppEvent} from '@uz/contract/events'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'
import {useUnsandboxed} from '#modules/connections/main'
import {useLayout, useUpdateLayout} from '#modules/layout/main'
import {createContext, use, useEffect, useEffectEvent} from 'react'

import {sandboxLine, sandboxNoticeFor, usesSandbox} from './sandbox-words'

export interface SandboxNoticeWords {
  line: string
  stillAsks: string
}

type Show = (notice: SandboxNoticeWords) => void

type SandboxOffAtReply = Extract<AppEvent, {type: 'SANDBOX_OFF_AT_REPLY'}>

interface ShownNotice {
  notice: SandboxNoticeWords | null
  show: Show
}

export const SandboxNoticeContext = createContext<ShownNotice | null>(null)

function useShownNotice() {
  const shown = use(SandboxNoticeContext)

  if (!shown) {
    throw new Error('useSandboxNotice needs <SandboxNoticeProvider> above it')
  }

  return shown
}

function useTell(show: Show) {
  const {sandboxNoticeShownFor} = useLayout()
  const update = useUpdateLayout()

  return (mode: PermissionMode, among: readonly Unsandboxed[]) => {
    const told = sandboxNoticeFor(mode, among, sandboxNoticeShownFor)

    if (told === null) return

    show({line: told.line, stillAsks: told.stillAsks})
    void update({sandboxNoticeShownFor: told.toldFor})
  }
}

/**
 * Told once for each Provider whose Sandbox can't run here, under a mode that
 * needs it: when that mode is chosen, or else at the first Reply sent to that
 * Provider under it. The line stays beside that mode while it's picked (ADR
 * 0018).
 */
export function useSandboxNotice() {
  const {notice, show} = useShownNotice()
  const found = useUnsandboxed()
  const tell = useTell(show)
  const line = sandboxLine(found)

  return {
    lineFor: (mode: PermissionMode) => (usesSandbox(mode) ? line : null),
    notice,
    chosen: (mode: PermissionMode) => tell(mode, found),
    sent: (mode: PermissionMode, provider: ProviderId) =>
      tell(
        mode,
        found.filter(unsandboxed => unsandboxed.provider === provider)
      ),
  }
}

/**
 * A Reply's own probe can find the Sandbox gone after the window last heard,
 * and a Retry never calls `sent` (ADR 0018).
 */
export function useTellAtReplyProbe(show: Show) {
  const tell = useTell(show)

  const probed = useEffectEvent(
    ({provider, reason, permissionMode}: SandboxOffAtReply) => {
      tell(permissionMode, [{provider, reason}])
    }
  )

  useEffect(
    () =>
      bridge().subscribe(event => {
        if (event.type === 'SANDBOX_OFF_AT_REPLY') probed(event)
      }),
    []
  )
}
