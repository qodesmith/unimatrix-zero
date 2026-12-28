import type {Diagnostics} from './main'
import type {Event as ElectronEvent, RenderProcessGoneDetails} from 'electron'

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
  diagnostics: Pick<Diagnostics, 'rendererCrashed'>
  publishCrash: () => void
  now: () => Date
  wait: (ms: number, run: () => void) => void
}

export function watchRendererCrashes({
  contents,
  diagnostics,
  publishCrash,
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
    publishCrash()

    if (waiting) return

    if (now().getTime() - reloadedAt < RELOAD_GUARD_MS) {
      waiting = true
      wait(RELOAD_GUARD_MS, reload)
    } else {
      reload()
    }
  })
}
