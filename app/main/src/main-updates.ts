import type {Diagnostics} from '#modules/diagnostics/main'
import type {ReportReader} from '#modules/reports/main'
import type {Machine} from '#modules/vendor-programs/main'
import type {ThisLaunch} from './this-launch'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderId} from '@uz/contract/providers'

import {fakeUpdate} from '#modules/dev/main'
import {goodTeller, reportsChannel} from '#modules/shell-launch/main'
import {
  bundleUpdates,
  createUpdates,
  removeOldBundles,
} from '#modules/updates/main'
import {
  DEV_MANIFEST,
  programsFor,
  removeOldPrograms,
} from '#modules/vendor-programs/main'
import {createWhatsNew} from '#modules/whats-new/main'
import {app} from 'electron'
import path from 'node:path'

import {startReports} from './main-reports'

interface UpdatesOptions extends Pick<
  ThisLaunch,
  'launch' | 'appVersion' | 'resources'
> {
  machine: Machine
  ownDownloads: () => Promise<void>
  fakeProvider: boolean
  checksOn: () => boolean
  connected: () => ProviderId[]
  publish: (event: AppEvent) => void
  diagnostics: Diagnostics
  reportReader: ReportReader
}

function restart() {
  const {APPIMAGE: appImage} = process.env

  // An AppImage's own executable is gone once it quits.
  app.relaunch({
    ...(appImage && {execPath: appImage}),
    // A file that opened this launch would open again.
    args: process.argv.slice(1).filter(arg => arg.startsWith('-')),
  })
  app.quit()
}

export function startUpdates({
  launch,
  appVersion,
  resources,
  machine,
  ownDownloads,
  fakeProvider,
  checksOn,
  connected,
  publish,
  diagnostics,
  reportReader,
}: UpdatesOptions) {
  const bundles =
    launch &&
    bundleUpdates({
      source: launch.updates,
      userData: machine.userData,
      version: launch.version,
      generation: launch.generation,
      failed: launch.failed,
      manifest: launch.manifest,
      programsFor: bundle => programsFor(connected(), machine, bundle),
      onManifest: publishCrash,
      ownDownloads,
    })

  const updates = createUpdates({
    find: async () => {
      if (bundles) return bundles.find()

      if (fakeProvider) return {update: fakeUpdate, blocked: null}

      throw new Error('A dev run has no updates: use --fake for a made-up one.')
    },
    checksOn,
    onChange: update => publish({type: 'UPDATE_CHANGED', update}),
    restart: launch ? restart : () => app.quit(),
    every: (ms, run) => setInterval(run, ms),
  })

  const reports = startReports(
    diagnostics,
    {
      shellGeneration: launch?.generation ?? null,
      channel: () =>
        reportsChannel(bundles && {manifest: bundles.manifest()}, DEV_MANIFEST),
      fixed: () => bundles?.manifest()?.fixed ?? [],
    },
    reportReader
  )

  const whatsNew = createWhatsNew({
    file: path.join(machine.userData, 'whats-new.json'),
    version: appVersion,
    reports,
  })

  const tellGood = goodTeller(app, () => {
    if (!launch) return

    removeOldBundles({
      userData: machine.userData,
      resources,
      version: launch.version,
    })
    // Once a launch: a later run would delete what an update just downloaded.
    void cleanUpOldPrograms()
  })

  let started = false

  function crash() {
    return reports.aboutCrash(diagnostics.crash())
  }

  function publishCrash() {
    publish({type: 'CRASH_CHANGED', crash: crash()})
  }

  async function cleanUpOldPrograms() {
    try {
      await removeOldPrograms(machine)
    } catch (error) {
      process.stderr.write(`Old programs: ${String(error)}\n`)
    }
  }

  return {
    commands: {updates, reports, whatsNew},
    publishCrash,

    snapshot: () => ({
      crash: crash(),
      update: updates.current(),
      whatsNew: whatsNew.current(),
    }),

    windowConnected() {
      tellGood()
      whatsNew.shown()

      if (started || !launch) return

      started = true
      updates.start()
    },
  }
}
