import type {App} from 'electron'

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
