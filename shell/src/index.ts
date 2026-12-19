import type {Chosen} from '#modules/loader/main'
import type {Launch} from '@uz/contract/launch'

import {recordGood, recordMigrating} from '#modules/launches/main'
import {chooseBundle} from '#modules/loader/main'
import {
  RELEASE_PUBLIC_KEY,
  TEST_PUBLIC_KEY,
  publicKeyOf,
} from '#modules/signature/main'
import {start} from '#modules/start/main'
import {MigratingSchema, SHELL_EVENTS} from '@uz/contract/launch'
import {app, dialog} from 'electron'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

declare const __UZ_DEV_MAIN_BUNDLE__: string | null
declare const __UZ_TEST_BUILD__: boolean
declare const __UZ_SHELL_GENERATION__: number

/** Fixed for good: every Tree and bundle lives under it (ADR 0012). */
const USER_DATA_FOLDER = 'unimatrix-zero'

const appEvents: NodeJS.EventEmitter = app

/** A test build runs from a harness, in a folder the harness names. */
const testUserData = __UZ_TEST_BUILD__
  ? process.env.UZ_TEST_USER_DATA
  : undefined

const devDataFolder = __UZ_DEV_MAIN_BUNDLE__
  ? process.env.UZ_DEV_DATA_FOLDER
  : undefined

// Before anything reads `userData`, and before the single-instance lock, which
// is kept per `userData`.
app.setPath(
  'userData',
  testUserData ??
    path.join(app.getPath('appData'), devDataFolder ?? USER_DATA_FOLDER)
)

/** MacOS may open the app with a file before main runs, so the shell keeps it. */
const openedFiles: string[] = []

function keepOpened(event: Electron.Event, file: string) {
  event.preventDefault()
  openedFiles.push(file)
}

app.on('open-file', keepOpened)

appEvents.once(
  SHELL_EVENTS.takeOpenedFiles,
  (take: (files: string[]) => void) => {
    app.off('open-file', keepOpened)
    take(openedFiles.splice(0))
  }
)

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else if (__UZ_DEV_MAIN_BUNDLE__) {
  void import(pathToFileURL(__UZ_DEV_MAIN_BUNDLE__).href)
} else {
  launch()
}

function launch() {
  const chosen = chooseBundle({
    userData: app.getPath('userData'),
    builtIn: path.join(process.resourcesPath, 'bundle'),
    key: publicKeyOf(__UZ_TEST_BUILD__ ? TEST_PUBLIC_KEY : RELEASE_PUBLIC_KEY),
    generation: __UZ_SHELL_GENERATION__,
  })

  if (chosen) {
    if (movesToApplications(chosen)) return

    answerMain(chosen)
  }

  void start(chosen, {
    tell: (title, message) => dialog.showErrorBox(title, message),
    relaunch: () => app.relaunch(),
    exit: code => app.exit(code),
    load: async url => {
      await import(url)
    },
  })
}

function answerMain({bundlesDir, info, manifest}: Chosen) {
  appEvents.on(SHELL_EVENTS.takeLaunch, (take: (launch: Launch) => void) => {
    take({
      version: info.version,
      generation: __UZ_SHELL_GENERATION__,
      manifest,
    })
  })

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- from the bundle, which may be newer than this shell: MigratingSchema parses it
  appEvents.on(SHELL_EVENTS.migrating, (migrating: unknown) => {
    const parsed = MigratingSchema.safeParse(migrating)

    if (parsed.success) recordMigrating(bundlesDir, info.version, parsed.data)
  })

  appEvents.once(SHELL_EVENTS.good, () => {
    recordGood(bundlesDir, info.version)
  })
}

/**
 * A first launch outside `/Applications` moves the app there, which relaunches
 * it. No bundle runs first: main must register its schemes before `ready`, and
 * the move needs `ready`.
 */
function movesToApplications({first}: Chosen) {
  if (
    process.platform !== 'darwin' ||
    !first ||
    testUserData !== undefined ||
    app.isInApplicationsFolder()
  ) {
    return false
  }

  void app.whenReady().then(moveToApplications)

  return true
}

function moveToApplications() {
  let moved = false

  try {
    moved = app.moveToApplicationsFolder()
  } catch {
    // The user turned down the password prompt for `/Applications`.
  }

  if (moved) return

  // Main can't start in this process, which is past `ready`.
  app.relaunch()
  app.exit(0)
}
