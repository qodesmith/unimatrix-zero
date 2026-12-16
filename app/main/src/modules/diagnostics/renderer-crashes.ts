import type {Diagnostics} from './main'
import type {AppEvent} from '@uz/contract/events'
import type {Event as ElectronEvent, RenderProcessGoneDetails} from 'electron'

import {ExitReasonSchema} from '@uz/contract/diagnostics'

/** A window that crashes again this soon after its reload stays crashed. */
export const RELOAD_GUARD_MS = 10_000

interface WindowContents {
  on(
    event: 'render-process-gone',
    listener: (event: ElectronEvent, details: RenderProcessGoneDetails) => void
  ): void
  reload(): void
}

interface WatchOptions {
  contents: WindowContents
  diagnostics: Pick<Diagnostics, 'record' | 'crashed' | 'crash'>
  publish: (event: AppEvent) => void
  now: () => Date
}

/** Reloads the window, so the reloaded page's `SNAPSHOT` shows the Band. */
export function watchRendererCrashes({
  contents,
  diagnostics,
  publish,
  now,
}: WatchOptions) {
  let reloadedAt = -Infinity

  contents.on('render-process-gone', (_event, {reason, exitCode}) => {
    if (reason === 'clean-exit') return

    diagnostics.record({
      process: 'renderer',
      provider: null,
      fatal: true,
      exit: {
        reason: ExitReasonSchema.catch('abnormal-exit').parse(reason),
        code: Number.isInteger(exitCode) ? exitCode : null,
      },
      errorClass: null,
      code: null,
      causes: [],
      frames: [],
    })
    diagnostics.crashed({process: 'renderer'})
    publish({type: 'CRASH_CHANGED', crash: diagnostics.crash()})

    const at = now().getTime()

    if (at - reloadedAt < RELOAD_GUARD_MS) return

    reloadedAt = at
    contents.reload()
  })
}
