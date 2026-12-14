import type {App, BrowserWindow} from 'electron'

/** The shell hands over the files macOS opened the app with before main ran. */
const TAKE_SHELL_FILES = 'uz:take-opened-files'

/**
 * Hands `opened` each file the system opens the app with: macOS sends
 * `open-file`, while Windows and Linux start the app, or a second copy of it,
 * with the file among its arguments.
 */
export function listenForOpenedFiles(
  app: App,
  window: () => BrowserWindow | null,
  opened: (file: string) => void
) {
  app.emit(TAKE_SHELL_FILES, (files: string[]) => {
    for (const file of files) opened(file)
  })

  app.on('open-file', (event, file) => {
    event.preventDefault()
    opened(file)
  })

  app.on('second-instance', (_event, argv) => {
    for (const file of argv.slice(1)) opened(file)

    const shown = window()

    if (shown?.isMinimized()) shown.restore()

    shown?.focus()
  })

  for (const file of process.argv.slice(1)) opened(file)
}
