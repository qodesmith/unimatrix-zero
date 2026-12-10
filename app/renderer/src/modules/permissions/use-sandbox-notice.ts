import type {PermissionMode} from '@uz/contract/permissions'

import {useUnsandboxed} from '#modules/connections/main'
import {useSettings, useUpdateSettings} from '#modules/settings/main'
import {useState} from 'react'

import {sandboxLine, stillAsks, usesSandbox} from './sandbox-words'

export interface SandboxNoticeWords {
  line: string
  stillAsks: string
}

interface Shown {
  mode: PermissionMode
  line: string
}

/**
 * Told once for each Provider, when a mode that needs the Sandbox is chosen
 * where its Sandbox can't run; the line stays beside that mode while it's
 * picked (ADR 0018).
 */
export function useSandboxNotice() {
  const found = useUnsandboxed()
  const {sandboxNoticeShownFor} = useSettings()
  const update = useUpdateSettings()
  const [shown, setShown] = useState<Shown | null>(null)
  const line = sandboxLine(found)

  function chosen(mode: PermissionMode) {
    const untold = found.filter(
      ({provider}) => !sandboxNoticeShownFor.includes(provider)
    )

    const untoldLine = sandboxLine(untold)

    if (!usesSandbox(mode) || untoldLine === null) return

    setShown({mode, line: untoldLine})
    void update({
      sandboxNoticeShownFor: [
        ...sandboxNoticeShownFor,
        ...untold.map(({provider}) => provider),
      ],
    })
  }

  const notice: SandboxNoticeWords | null =
    shown === null ? null : {line: shown.line, stillAsks: stillAsks(shown.mode)}

  return {
    lineFor: (mode: PermissionMode) => (usesSandbox(mode) ? line : null),
    notice,
    chosen,
    close: () => setShown(null),
  }
}
