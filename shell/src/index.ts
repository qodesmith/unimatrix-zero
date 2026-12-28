import type {Chosen} from '#modules/loader/main'
import type {Launch, UpdateSource} from '@uz/contract/launch'

import {getFirstBundle} from '#modules/first-bundle/main'
import {recordGood, recordMigrating} from '#modules/launches/main'
import {chooseBundle} from '#modules/loader/main'
import {start} from '#modules/start/main'
import {MANIFEST_FILE} from '@uz/app-bundle'
import {
  publicKeyOf,
  RELEASE_PUBLIC_KEY,
  TEST_PUBLIC_KEY,
} from '@uz/app-bundle/signature'
import {MigratingSchema, SHELL_EVENTS} from '@uz/contract/launch'
import {DOWNLOAD_PAGE} from '@uz/contract/updates'
import {app, dialog} from 'electron'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

declare const __UZ_DEV_MAIN_BUNDLE__: string | null
declare const __UZ_TEST_BUILD__: boolean
declare const __UZ_SHELL_GENERATION__: number

/** Never rename: every user's Trees and bundles live under it. */
const USER_DATA_FOLDER = 'unimatrix-zero'

const appEvents: NodeJS.EventEmitter = app

const testUserData = __UZ_TEST_BUILD__
  ? process.env.UZ_TEST_USER_DATA
  : undefined

const devDataFolder = __UZ_DEV_MAIN_BUNDLE__
  ? process.env.UZ_DEV_DATA_FOLDER
  : undefined

app.setPath(
  'userData',
  testUserData ??
    path.join(app.getPath('appData'), devDataFolder ?? USER_DATA_FOLDER)
)

const testUpdates = __UZ_TEST_BUILD__ ? process.env.UZ_TEST_UPDATES : undefined

const updates: UpdateSource = {
  manifestUrl: `${testUpdates ?? DOWNLOAD_PAGE}/${MANIFEST_FILE}`,
  releasesUrl: testUpdates
    ? `${testUpdates}/releases`
    : 'https://github.com/qodesmith/unimatrix-zero/releases/download',
  publicKey: __UZ_TEST_BUILD__ ? TEST_PUBLIC_KEY : RELEASE_PUBLIC_KEY,
}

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
  await import(pathToFileURL(__UZ_DEV_MAIN_BUNDLE__).href)
} else {
  // Electron holds `ready` back until this module has run, and main must
  // register its schemes before `ready`.
  await launch()
}

async function launch() {
  const options = {
    userData: app.getPath('userData'),
    builtIn: path.join(process.resourcesPath, 'bundle'),
    key: publicKeyOf(updates.publicKey),
    generation: __UZ_SHELL_GENERATION__,
  }

  let chosen = chooseBundle(options)

  if (chosen) {
    if (movesToApplications(chosen)) return

    if (await getFirstBundle(chosen, {...options, source: updates})) {
      chosen = chooseBundle(options) ?? chosen
    }

    answerMain(chosen)
  }

  await start(chosen, {
    tell: (title, message) => dialog.showErrorBox(title, message),
    relaunch: () => {
      const {APPIMAGE: appImage} = process.env

      // An AppImage's own executable is gone once it quits.
      app.relaunch(appImage ? {execPath: appImage} : {})
    },
    exit: code => app.exit(code),
    load: async url => {
      await import(url)
    },
  })
}

function answerMain({bundlesDir, failed, info, manifest}: Chosen) {
  appEvents.on(SHELL_EVENTS.takeLaunch, (take: (launch: Launch) => void) => {
    take({
      version: info.version,
      generation: __UZ_SHELL_GENERATION__,
      manifest,
      updates,
      failed,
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
    // The user said no.
  }

  if (moved) return

  app.relaunch()
  app.exit(0)
}
