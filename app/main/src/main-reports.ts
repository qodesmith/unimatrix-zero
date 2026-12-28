import type {Database} from '#modules/database/main'
import type {Diagnostics} from '#modules/diagnostics/main'
import type {ReportReader} from '#modules/reports/main'
import type {SettingsStore} from '#modules/settings/main'
import type {Trees} from '#modules/trees/main'
import type {Fixed, ReportsChannel} from '@uz/contract/manifest'

import {createReportReader, createReports} from '#modules/reports/main'
import {vendorVersionFor} from '#modules/vendor-programs/main'
import {app, clipboard, net} from 'electron'
import {randomUUID} from 'node:crypto'
import path from 'node:path'

export function connectReportReader(
  diagnostics: Diagnostics,
  {
    db,
    trees,
    settings,
  }: {
    db: Database
    trees: Pick<Trees, 'get'>
    settings: Pick<SettingsStore, 'read'>
  }
) {
  const reader = createReportReader({
    db,
    tree: id => trees.get(id),
    settings: () => settings.read(),
  })

  diagnostics.readFrom(reader)

  return reader
}

export function startReports(
  diagnostics: Diagnostics,
  launch: {
    shellGeneration: number | null
    channel: () => ReportsChannel | undefined
    fixed: () => Fixed[]
  },
  reader: ReportReader
) {
  return createReports({
    entries: () => diagnostics.entries(),
    about: diagnostics.about,
    shellGeneration: launch.shellGeneration,
    reader,
    vendorVersion: provider => vendorVersionFor(provider),
    channel: launch.channel,
    fixed: launch.fixed,
    fetch: globalThis.fetch,
    isOnline: () => net.isOnline(),
    now: () => new Date(),
    newId: randomUUID,
    clipboard,
    lastCommand: () => diagnostics.lastCommand(),
    sentFile: path.join(app.getPath('userData'), 'sent-reports.json'),
  })
}
