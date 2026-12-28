import type {Migrating} from '@uz/contract/launch'
import type {
  Manifest,
  ReportsChannel,
  SignedManifest,
} from '@uz/contract/manifest'

import {LaunchSchema, SHELL_EVENTS} from '@uz/contract/launch'
import {SignedManifestSchema} from '@uz/contract/manifest'

type AppEvents = Pick<NodeJS.EventEmitter, 'emit'>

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
    updates: parsed.data.updates,
    failed: parsed.data.failed,
    manifest: manifest.success ? manifest.data : null,
  }
}

export function reportsChannel(
  launch: {manifest: SignedManifest | null} | null,
  devManifest: Manifest
): ReportsChannel | undefined {
  return launch ? launch.manifest?.reports : devManifest.reports
}

export function tellMigrating(app: AppEvents, migrating: Migrating) {
  app.emit(SHELL_EVENTS.migrating, migrating)
}

/**
 * The shell listens for "good" once a launch, so when recording it fails, a
 * later tell can't fix that: the shell may still roll back, and `onGood` must
 * not run.
 */
export function goodTeller(app: AppEvents, onGood: () => void) {
  let told = false

  return () => {
    const first = !told
    told = true
    app.emit(SHELL_EVENTS.good)

    if (first) onGood()
  }
}
