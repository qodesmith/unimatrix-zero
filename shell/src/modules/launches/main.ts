import type {Migrating} from '@uz/contract/launch'

import {MigratingSchema} from '@uz/contract/launch'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

/** The loader's record of how each bundle's launches went (ADR 0007). */
const LaunchesSchema = z.object({
  /** The last known good bundle. */
  good: z.string().nullable(),
  /** A bundle not yet good, and what to put back if it never gets there. */
  trying: z
    .object({version: z.string(), restore: MigratingSchema.nullable()})
    .nullable(),
  /** Bundles that never got to good: never chosen again. */
  failed: z.array(z.string()),
  /** The highest manifest `sequence` that checked. */
  sequence: z.int().nonnegative(),
})

export type Launches = z.infer<typeof LaunchesSchema>

const FIRST: Launches = {good: null, trying: null, failed: [], sequence: 0}

function launchesFile(bundlesDir: string) {
  return path.join(bundlesDir, 'launches.json')
}

/** Null on a first launch. A record that won't parse starts over. */
export function readLaunches(bundlesDir: string): Launches | null {
  let text: string

  try {
    text = fs.readFileSync(launchesFile(bundlesDir), 'utf8')
  } catch {
    return null
  }

  try {
    return LaunchesSchema.parse(JSON.parse(text))
  } catch {
    return FIRST
  }
}

export function writeLaunches(bundlesDir: string, launches: Launches) {
  fs.mkdirSync(bundlesDir, {recursive: true})
  const file = launchesFile(bundlesDir)
  const incoming = `${file}.incoming`
  fs.writeFileSync(incoming, `${JSON.stringify(launches, null, 2)}\n`)
  fs.renameSync(incoming, file)
}

/**
 * A bundle still trying when the app last quit never got to good: it fails,
 * and the database goes back to how it was before it migrated.
 */
export function settle(launches: Launches | null) {
  const record = launches ?? FIRST
  const {trying} = record

  if (!trying || trying.version === record.good) {
    return {launches: {...record, trying: null}, restore: null}
  }

  return {
    launches: {
      ...record,
      trying: null,
      failed: [...new Set([...record.failed, trying.version])],
    },
    restore: trying.restore,
  }
}

/** Puts the database file back as `restore` says, as main's own guard does. */
export function putBack({file, backup}: Migrating) {
  const incoming = `${file}.incoming`

  if (backup) fs.copyFileSync(backup, incoming)

  for (const suffix of ['-wal', '-shm']) fs.rmSync(file + suffix, {force: true})

  if (backup) fs.renameSync(incoming, file)
  else fs.rmSync(file, {force: true})
}

/**
 * Newest first, then the last known good bundle, then the built-in copy. A
 * failed bundle is skipped, unless it is the built-in copy, which is the last
 * resort.
 */
export function bundleOrder(
  onDisk: string[],
  {good, failed}: Launches,
  builtIn: string | null
) {
  const newestFirst = onDisk
    .filter(version => !failed.includes(version))
    .toSorted(compareVersions)
    .toReversed()

  const order = [...newestFirst, good, builtIn].filter(
    (version): version is string => version !== null
  )

  return [...new Set(order)]
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.]+))?/

/** Semver order: a prerelease sorts before its release. */
function compareVersions(a: string, b: string) {
  const [, ...left] = VERSION.exec(a) ?? []
  const [, ...right] = VERSION.exec(b) ?? []

  for (let index = 0; index < 3; index++) {
    const difference = Number(left[index]) - Number(right[index])

    if (difference !== 0) return difference
  }

  const [leftPre, rightPre] = [left[3], right[3]]

  if (leftPre === rightPre) return 0

  if (leftPre === undefined) return 1

  if (rightPre === undefined) return -1

  return leftPre < rightPre ? -1 : 1
}

/** A bundle not yet good is about to run: it fails unless it gets there. */
export function recordTrying(bundlesDir: string, version: string) {
  const launches = readLaunches(bundlesDir) ?? FIRST

  if (version === launches.good) return

  writeLaunches(bundlesDir, {...launches, trying: {version, restore: null}})
}

/** Main is about to migrate the database for the bundle being tried. */
export function recordMigrating(
  bundlesDir: string,
  version: string,
  restore: Migrating
) {
  const launches = readLaunches(bundlesDir) ?? FIRST

  if (launches.trying?.version !== version) return

  writeLaunches(bundlesDir, {...launches, trying: {version, restore}})
}

export function recordGood(bundlesDir: string, version: string) {
  const launches = readLaunches(bundlesDir) ?? FIRST

  writeLaunches(bundlesDir, {
    ...launches,
    good: version,
    trying: null,
    failed: launches.failed.filter(failed => failed !== version),
  })
}
