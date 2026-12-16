import type {Diagnostics} from './main'
import type {AppEvent} from '@uz/contract/events'
import type {Event as ElectronEvent, RenderProcessGoneDetails} from 'electron'

/**
 * A window that crashes again this soon after its reload waits this long
 * before the next one, so a crash at load never spins.
 */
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
  diagnostics: Pick<Diagnostics, 'rendererCrashed' | 'crash'>
  publish: (event: AppEvent) => void
  now: () => Date
  wait: (ms: number, run: () => void) => void
}

/** Reloads the window, so the reloaded page's `SNAPSHOT` shows the Band. */
export function watchRendererCrashes({
  contents,
  diagnostics,
  publish,
  now,
  wait,
}: WatchOptions) {
  let reloadedAt = -Infinity
  let waiting = false

  function reload() {
    waiting = false
    reloadedAt = now().getTime()
    contents.reload()
  }

  contents.on('render-process-gone', (_event, {reason, exitCode}) => {
    if (reason === 'clean-exit') return

    diagnostics.rendererCrashed(reason, exitCode)
    publish({type: 'CRASH_CHANGED', crash: diagnostics.crash()})

    if (waiting) return

    if (now().getTime() - reloadedAt < RELOAD_GUARD_MS) {
      waiting = true
      wait(RELOAD_GUARD_MS, reload)
    } else {
      reload()
    }
  })
}
