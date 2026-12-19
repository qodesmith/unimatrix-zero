import {rootsOf, startDiagnostics} from '#modules/diagnostics/main'
import {AboutSchema} from '@uz/contract/diagnostics'
import {app} from 'electron'
import path from 'node:path'

/**
 * Diagnostics for this launch, recording main's own uncaught errors. The caller
 * calls `quitCleanly` once its quit work is done, which removes the launch
 * marker. Electron quits on SIGINT and SIGTERM too, so stopping `bun run dev`
 * isn't a crash.
 */
export function startMainDiagnostics(appFolder: string, appVersion: string) {
  const diagnostics = startDiagnostics({
    folder: path.join(app.getPath('userData'), 'logs'),
    about: {
      appVersion,
      electronVersion: process.versions.electron,
      platform: AboutSchema.shape.platform
        .catch('other')
        .parse(process.platform),
      arch: AboutSchema.shape.arch.catch('other').parse(process.arch),
    },
    roots: rootsOf(appFolder),
    now: () => new Date(),
  })

  process.on('uncaughtException', error => diagnostics.recordError(error))
  process.on('unhandledRejection', reason => {
    process.stderr.write(
      `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}\n`
    )
    diagnostics.recordError(reason)
  })

  return diagnostics
}
