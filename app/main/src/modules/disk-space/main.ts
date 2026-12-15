import type {Trees} from '#modules/trees/main'
import type {AppEvent} from '@uz/contract/events'
import type {DiskSpace} from '@uz/contract/storage'

import {GIB, fitsOnDisk} from '@uz/contract/sizes'
import fs from 'node:fs/promises'

const CHECK_EVERY_MS = 60_000

/** Low below the smaller of these. */
const LOW_DISK_BYTES = 5 * GIB

const LOW_DISK_SHARE = 0.05

interface Disk {
  free: number
  total: number
}

async function measureDisk(folder: string): Promise<Disk> {
  const {bavail, blocks, bsize} = await fs.statfs(folder)

  return {free: bavail * bsize, total: blocks * bsize}
}

export async function freeOn(folder: string) {
  return (await measureDisk(folder)).free
}

const RANK = {ok: 0, low: 1, critical: 2} as const

function levelOf({free, total}: Disk) {
  // Where not even an empty write fits, so every fit check refuses.
  if (!fitsOnDisk(0, free)) return 'critical'

  if (free < Math.min(LOW_DISK_BYTES, LOW_DISK_SHARE * total)) return 'low'

  return 'ok'
}

function worstOf(disks: Disk[]): DiskSpace {
  let worst: DiskSpace = {level: 'ok'}

  for (const disk of disks) {
    const level = levelOf(disk)

    if (level === 'ok' || RANK[level] < RANK[worst.level]) continue

    if (worst.level !== level || disk.free < worst.free) {
      worst = {level, free: disk.free}
    }
  }

  return worst
}

function freeOf(disk: DiskSpace) {
  return disk.level === 'ok' ? null : disk.free
}

function same(a: DiskSpace, b: DiskSpace) {
  return a.level === b.level && freeOf(a) === freeOf(b)
}

interface DiskSpaceDeps {
  userData: string
  trees: Pick<Trees, 'list'>
  publish: (event: AppEvent) => void
  measure?: (folder: string) => Promise<Disk>
  every?: (run: () => Promise<void>) => void
}

/** The worst disk the app or a Linked folder is on. A gone folder is skipped. */
export function createDiskSpace({
  userData,
  trees,
  publish,
  measure = measureDisk,
  every = run => setInterval(() => void run(), CHECK_EVERY_MS).unref(),
}: DiskSpaceDeps) {
  let disk: DiskSpace = {level: 'ok'}

  function folders() {
    return [
      userData,
      ...trees.list().flatMap(({linkedFolder}) => linkedFolder?.path ?? []),
    ]
  }

  async function check() {
    const measured = await Promise.allSettled(
      folders().map(async folder => measure(folder))
    )

    const next = worstOf(
      measured.flatMap(result =>
        result.status === 'fulfilled' ? [result.value] : []
      )
    )

    if (same(disk, next)) return

    disk = next
    publish({type: 'DISK_SPACE_CHANGED', disk})
  }

  return {
    current: () => disk,
    check,
    start() {
      void check()
      every(check)
    },
  }
}

/** Checks at once, then every minute. */
export function startDiskSpace(
  userData: string,
  trees: Pick<Trees, 'list'>,
  publish: (event: AppEvent) => void
) {
  const diskSpace = createDiskSpace({userData, trees, publish})
  diskSpace.start()

  return diskSpace
}
