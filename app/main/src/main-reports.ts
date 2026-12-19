import type {Diagnostics} from '#modules/diagnostics/main'
import type {ReportsChannel} from '@uz/contract/manifest'

import {createReports} from '#modules/reports/main'
import {vendorVersionFor} from '#modules/vendor-programs/main'
import {app, clipboard, net} from 'electron'
import {randomUUID} from 'node:crypto'
import path from 'node:path'

/**
 * "Report a problem…". The record of sent Reports sits in `userData`, outside
 * Diagnostics' `logs`, so Clear diagnostics leaves it (ADR 0017).
 */
export function startReports(
  diagnostics: Diagnostics,
  channel: ReportsChannel | undefined
) {
  return createReports({
    entries: () => diagnostics.entries(),
    about: diagnostics.about,
    vendorVersion: provider => vendorVersionFor(provider),
    channel,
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
