import type {PermissionMode} from '@uz/contract/permissions'

import {useUnsandboxed} from '#modules/connections/main'
import {useSettings, useUpdateSettings} from '#modules/settings/main'
import {useState} from 'react'

import {sandboxLine, stillAsks, usesSandbox} from './sandbox-words'

export interface SandboxNoticeWords {
  line: string
  stillAsks: string
}

/**
 * Told once, when a mode that needs the Sandbox is chosen where it can't run;
 * the line stays beside that mode while it's picked (ADR 0018).
 */
export function useSandboxNotice() {
  const found = useUnsandboxed()
  const {sandboxNoticeShown} = useSettings()
  const update = useUpdateSettings()
  const [shownFor, setShownFor] = useState<PermissionMode | null>(null)
  const line = sandboxLine(found)

  function chosen(mode: PermissionMode) {
    if (sandboxNoticeShown || !usesSandbox(mode) || line === null) return

    setShownFor(mode)
    void update({sandboxNoticeShown: true})
  }

  const notice: SandboxNoticeWords | null =
    shownFor === null || line === null
      ? null
      : {line, stillAsks: stillAsks(shownFor)}

  return {
    lineFor: (mode: PermissionMode) => (usesSandbox(mode) ? line : null),
    notice,
    chosen,
    close: () => setShownFor(null),
  }
}
