import {app} from 'electron'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

declare const __UZ_DEV_MAIN_BUNDLE__: string | null

const devDataFolder = __UZ_DEV_MAIN_BUNDLE__
  ? process.env.UZ_DEV_DATA_FOLDER
  : undefined

if (devDataFolder) {
  app.setPath('userData', path.join(app.getPath('appData'), devDataFolder))
}

/** MacOS may open the app with a file before main runs, so the shell keeps it. */
const openedFiles: string[] = []

function keepOpened(event: Electron.Event, file: string) {
  event.preventDefault()
  openedFiles.push(file)
}

app.on('open-file', keepOpened)

const appEvents: NodeJS.EventEmitter = app

appEvents.once('uz:take-opened-files', (take: (files: string[]) => void) => {
  app.off('open-file', keepOpened)
  take(openedFiles.splice(0))
})

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else if (__UZ_DEV_MAIN_BUNDLE__) {
  void import(pathToFileURL(__UZ_DEV_MAIN_BUNDLE__).href)
} else {
  throw new Error(
    'The packaged shell loads a verified bundle (ADR 0007); not built yet.'
  )
}
