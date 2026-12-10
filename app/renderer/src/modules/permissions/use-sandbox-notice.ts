import type {Unsandboxed} from '#modules/connections/main'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

import {useUnsandboxed} from '#modules/connections/main'
import {useLayout, useUpdateLayout} from '#modules/layout/main'
import {useState} from 'react'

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

interface Shown {
  mode: PermissionMode
  line: string
}

/**
 * Told once for each Provider whose Sandbox can't run here, under a mode that
 * needs it: when that mode is chosen, or else at the first Reply sent to that
 * Provider under it. The line stays beside that mode while it's picked (ADR
 * 0018).
 */
export function useSandboxNotice() {
  const found = useUnsandboxed()
  const {sandboxNoticeShownFor} = useLayout()
  const update = useUpdateLayout()
  const [shown, setShown] = useState<Shown | null>(null)
  const line = sandboxLine(found)

  function tell(mode: PermissionMode, among: readonly Unsandboxed[]) {
    const told = sandboxNoticeFor(mode, among, sandboxNoticeShownFor)

    if (told === null) return

    setShown({mode, line: told.line})
    void update({sandboxNoticeShownFor: told.toldFor})
  }

  const notice: SandboxNoticeWords | null =
    shown === null ? null : {line: shown.line, stillAsks: stillAsks(shown.mode)}

  return {
    lineFor: (mode: PermissionMode) => (usesSandbox(mode) ? line : null),
    notice,
    chosen: (mode: PermissionMode) => tell(mode, found),
    sending: (mode: PermissionMode, provider: ProviderId) =>
      tell(
        mode,
        found.filter(unsandboxed => unsandboxed.provider === provider)
      ),
    close: () => setShown(null),
  }
}
