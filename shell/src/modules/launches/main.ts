import type {Migrating} from '@uz/contract/launch'

import {MigratingSchema} from '@uz/contract/launch'
import fs from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

const LaunchesSchema = z.object({
  good: z.string().nullable(),
  trying: z
    .object({version: z.string(), restore: MigratingSchema.nullable()})
    .nullable(),
  failed: z.array(z.string()),
  sequence: z.int().nonnegative(),
})

export type Launches = z.infer<typeof LaunchesSchema>

const FIRST: Launches = {good: null, trying: null, failed: [], sequence: 0}

function launchesFile(bundlesDir: string) {
  return path.join(bundlesDir, 'launches.json')
}

function incomingOf(file: string) {
  return `${file}.incoming`
}

const TRIES = 10
const WAIT_MS = 100

const LockedSchema = z.object({code: z.enum(['EPERM', 'EACCES', 'EBUSY'])})

/**
 * Windows refuses to read, replace or delete a file another program has open,
 * such as an antivirus scan. Each call blocks the process, for a second at
 * most.
 */
function onceUnlocked<T>(run: () => T): T {
  for (let tries = 1; ; tries++) {
    try {
      return run()
    } catch (error) {
      if (tries === TRIES || !LockedSchema.safeParse(error).success) throw error
    }

    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS)
  }
}

/**
 * An `.incoming` file is a write whose last rename failed, so it is newer than
 * `launches.json`. Older shells wrote it directly, so theirs may be cut short.
 */
export function readLaunches(bundlesDir: string): Launches | null {
  const file = launchesFile(bundlesDir)
  const incoming = readText(incomingOf(file))
  const text = readText(file)

  return (
    (incoming === null ? null : parsed(incoming)) ??
    (text === null ? null : (parsed(text) ?? FIRST))
  )
}

function readText(file: string) {
  try {
    return onceUnlocked(() => fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function parsed(text: string): Launches | null {
  try {
    return LaunchesSchema.parse(JSON.parse(text))
  } catch {
    return null
  }
}

export function writeLaunches(bundlesDir: string, launches: Launches) {
  fs.mkdirSync(bundlesDir, {recursive: true})
  const file = launchesFile(bundlesDir)
  const incoming = incomingOf(file)
  const part = `${file}.part`
  const text = `${JSON.stringify(launches, null, 2)}\n`
  onceUnlocked(() => fs.writeFileSync(part, text))
  // `incoming` may hold the only record that a version is good, so a crash must
  // not cut it short.
  onceUnlocked(() => fs.renameSync(part, incoming))

  try {
    onceUnlocked(() => fs.renameSync(incoming, file))
  } catch (error) {
    if (!LockedSchema.safeParse(error).success) throw error

    // `readLaunches` takes the record from the incoming file.
    process.stderr.write(`launches.json stayed locked: ${String(error)}\n`)
  }
}

interface Settled {
  launches: Launches
  restore: Migrating | null
}

export function settle(launches: Launches | null): Settled {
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

/** Puts the database file back as main's own guard does. */
export function putBack({file, backup}: Migrating) {
  const incoming = incomingOf(file)

  if (backup) onceUnlocked(() => fs.copyFileSync(backup, incoming))

  for (const suffix of ['-wal', '-shm']) {
    onceUnlocked(() => fs.rmSync(file + suffix, {force: true}))
  }

  onceUnlocked(() => {
    if (backup) fs.renameSync(incoming, file)
    else fs.rmSync(file, {force: true})
  })
}

/**
 * A failed bundle is skipped, unless it is the built-in copy, which is the last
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

export function recordTrying(bundlesDir: string, version: string) {
  const launches = readLaunches(bundlesDir) ?? FIRST

  if (version === launches.good) return

  // A restore still pending here is a `putBack` that failed on this launch.
  const restore = launches.trying?.restore ?? null

  writeLaunches(bundlesDir, {...launches, trying: {version, restore}})
}

export function recordMigrating(
  bundlesDir: string,
  version: string,
  restore: Migrating
) {
  const launches = readLaunches(bundlesDir) ?? FIRST

  if (launches.trying?.version !== version) return

  // A restore already here is from a failed `putBack`: only its backup predates
  // the failed version's migration.
  writeLaunches(bundlesDir, {
    ...launches,
    trying: {version, restore: launches.trying.restore ?? restore},
  })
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
