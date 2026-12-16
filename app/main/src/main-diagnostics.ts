import {rootsOf, startDiagnostics} from '#modules/diagnostics/main'
import {aboutOf} from '@uz/contract/diagnostics'
import {app} from 'electron'
import path from 'node:path'

/**
 * Diagnostics for this launch, recording main's own uncaught errors. A quit
 * removes the launch marker, and Electron quits on SIGINT and SIGTERM too, so
 * stopping `bun run dev` isn't a crash.
 */
export function startMainDiagnostics(appFolder: string) {
  const diagnostics = startDiagnostics({
    folder: path.join(app.getPath('userData'), 'logs'),
    about: aboutOf({
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
    }),
    roots: rootsOf(appFolder),
    now: () => new Date(),
  })

  app.on('will-quit', () => diagnostics.quitCleanly())

  process.on('uncaughtException', error => diagnostics.recordError(error))
  process.on('unhandledRejection', reason => {
    process.stderr.write(
      `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}\n`
    )
    diagnostics.recordError(reason)
  })

  return diagnostics
}
