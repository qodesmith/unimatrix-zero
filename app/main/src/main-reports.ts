import type {Database} from '#modules/database/main'
import type {Diagnostics} from '#modules/diagnostics/main'
import type {ReportReader} from '#modules/reports/main'
import type {SettingsStore} from '#modules/settings/main'
import type {Trees} from '#modules/trees/main'
import type {ReportsChannel} from '@uz/contract/manifest'

import {createReportReader, createReports} from '#modules/reports/main'
import {vendorVersionFor} from '#modules/vendor-programs/main'
import {app, clipboard, net} from 'electron'
import {randomUUID} from 'node:crypto'
import path from 'node:path'

/** Diagnostics and Reports read the Settings and Trees through one reader. */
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

/**
 * "Report a problem…". The record of sent Reports sits in `userData`, outside
 * Diagnostics' `logs`, so Clear diagnostics leaves it (ADR 0017).
 */
export function startReports(
  diagnostics: Diagnostics,
  launch: {
    shellGeneration: number | null
    channel: ReportsChannel | undefined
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
    // Node's fetch, as main's other requests use: `net.fetch` goes through
    // the window's session, whose hardening cancels any origin it doesn't list.
    fetch: globalThis.fetch,
    isOnline: () => net.isOnline(),
    now: () => new Date(),
    newId: randomUUID,
    clipboard,
    lastCommand: () => diagnostics.lastCommand(),
    sentFile: path.join(app.getPath('userData'), 'sent-reports.json'),
  })
}
