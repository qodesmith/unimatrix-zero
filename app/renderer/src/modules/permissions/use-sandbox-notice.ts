import type {Unsandboxed} from '#modules/connections/main'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

import {useUnsandboxed} from '#modules/connections/main'
import {useLayout, useUpdateLayout} from '#modules/layout/main'
import {createContext, use} from 'react'

import {
  sandboxLine,
  sandboxNoticeFor,
  stillAsks,
  usesSandbox,
} from './sandbox-words'

export interface SandboxNoticeWords {
  line: string
  stillAsks: string
}

interface ShownNotice {
  notice: SandboxNoticeWords | null
  show: (notice: SandboxNoticeWords) => void
}

export const SandboxNoticeContext = createContext<ShownNotice | null>(null)

function useShownNotice() {
  const shown = use(SandboxNoticeContext)

  if (!shown) {
    throw new Error('useSandboxNotice needs <SandboxNoticeProvider> above it')
  }

  return shown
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
  const {sandboxNoticeShownFor} = useLayout()
  const update = useUpdateLayout()
  const line = sandboxLine(found)

  function tell(mode: PermissionMode, among: readonly Unsandboxed[]) {
    const told = sandboxNoticeFor(mode, among, sandboxNoticeShownFor)

    if (told === null) return

    show({line: told.line, stillAsks: stillAsks(mode)})
    void update({sandboxNoticeShownFor: told.toldFor})
  }

  return {
    lineFor: (mode: PermissionMode) => (usesSandbox(mode) ? line : null),
    notice,
    chosen: (mode: PermissionMode) => tell(mode, found),
    sending: (mode: PermissionMode, provider: ProviderId) =>
      tell(
        mode,
        found.filter(unsandboxed => unsandboxed.provider === provider)
      ),
  }
}
