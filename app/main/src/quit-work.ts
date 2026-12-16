import type {App} from 'electron'

/**
 * Runs each quit step on `will-quit`, in order, even when `open` throws: a
 * window that opened before the throw still quits, and the launch marker the
 * last step removes must go with it.
 */
export function openThenQuitWork(
  app: App,
  open: () => void,
  quitSteps: (() => void)[]
) {
  try {
    open()
  } finally {
    for (const step of quitSteps) app.on('will-quit', step)
  }
}
