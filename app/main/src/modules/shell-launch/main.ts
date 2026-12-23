import type {Migrating} from '@uz/contract/launch'
import type {Manifest, ReportsChannel} from '@uz/contract/manifest'

import {LaunchSchema, SHELL_EVENTS} from '@uz/contract/launch'
import {SignedManifestSchema} from '@uz/contract/manifest'

type AppEvents = Pick<NodeJS.EventEmitter, 'emit'>

/** Null in a dev run, which has no loader (ADR 0007). */
export function takeLaunch(app: AppEvents) {
  const answers: unknown[] = []

  app.emit(
    SHELL_EVENTS.takeLaunch,
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- from the shell, which may be older than this bundle: LaunchSchema parses it
    (launch: unknown) => answers.push(launch)
  )

  const parsed = LaunchSchema.safeParse(answers[0])

  if (!parsed.success) return null

  const manifest = SignedManifestSchema.safeParse(parsed.data.manifest)

  return {
    version: parsed.data.version,
    generation: parsed.data.generation,
    manifest: manifest.success ? manifest.data : null,
  }
}

/**
 * An installed app reads the signed manifest, so turning the relay off needs no
 * release.
 */
export function reportsChannel(
  launch: ReturnType<typeof takeLaunch>,
  devManifest: Manifest
): ReportsChannel | undefined {
  return launch ? launch.manifest?.reports : devManifest.reports
}

/** So the shell can put the database back if this bundle never gets to good. */
export function tellMigrating(app: AppEvents, migrating: Migrating) {
  app.emit(SHELL_EVENTS.migrating, migrating)
}

/** The database opened, migrations ran and the window rendered. */
export function tellGood(app: AppEvents) {
  app.emit(SHELL_EVENTS.good)
}
