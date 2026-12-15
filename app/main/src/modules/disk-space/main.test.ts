import type {AppEvent} from '@uz/contract/events'
import type {Tree} from '@uz/contract/trees'

import {fromPartial} from '@total-typescript/shoehorn'
import {GIB, MIB} from '@uz/contract/sizes'
import {beforeEach, expect, it} from 'vitest'

import {createDiskSpace} from './main'

interface Disk {
  free: number
  total: number
}

const BIG = 1000 * GIB

let disks: Map<string, Disk>
let linked: (string | null)[]
let published: AppEvent[]
let ticks: (() => Promise<void>)[]

beforeEach(() => {
  disks = new Map([['/user-data', {free: 100 * GIB, total: BIG}]])
  linked = []
  published = []
  ticks = []
})

function launch() {
  return createDiskSpace({
    userData: '/user-data',
    trees: {
      list: () =>
        linked.map(path =>
          fromPartial<Tree>({linkedFolder: path === null ? null : {path}})
        ),
    },
    publish: event => published.push(event),
    measure: async folder => {
      const disk = disks.get(folder)

      if (!disk) throw Object.assign(new Error('gone'), {code: 'ENOENT'})

      return disk
    },
    every: run => {
      ticks.push(run)
    },
  })
}

async function checked(disk: Disk) {
  disks.set('/user-data', disk)
  const diskSpace = launch()
  await diskSpace.check()

  return diskSpace.current()
}

it.each([
  ['low', 'just under 5 GiB free on a disk whose 5% is more', 5 * GIB - 1, BIG],
  ['ok', '5 GiB free on a disk whose 5% is more', 5 * GIB, BIG],
  [
    'low',
    'just under 5% free on a disk whose 5 GiB is more',
    2 * GIB - 1,
    40 * GIB,
  ],
  ['ok', '5% free on a disk whose 5 GiB is more', 2 * GIB, 40 * GIB],
  ['critical', 'just under 1 GiB free', GIB - 1, BIG],
  ['low', '1 GiB free', GIB, BIG],
])('is %s with %s', async (level, _case, free, total) => {
  expect((await checked({free, total})).level).toBe(level)
})

it('counts a Linked folder’s disk, skips a folder that is gone, and names the least free on the worst disks', async () => {
  disks.set('/user-data', {free: 4 * GIB, total: BIG})
  disks.set('/linked/one', {free: 3 * GIB, total: BIG})
  disks.set('/linked/two', {free: 900 * MIB, total: BIG})
  linked = [null, '/linked/one', '/linked/gone']
  const diskSpace = launch()

  await diskSpace.check()

  expect(diskSpace.current()).toEqual({level: 'low', free: 3 * GIB})

  linked = [...linked, '/linked/two']
  await diskSpace.check()

  expect(diskSpace.current()).toEqual({level: 'critical', free: 900 * MIB})
})

it('checks at once and again on its timer, and tells the window only when the level or what is free changes', async () => {
  disks.set('/user-data', {free: 4 * GIB, total: BIG})
  launch().start()

  await expect
    .poll(() => published)
    .toEqual([
      {type: 'DISK_SPACE_CHANGED', disk: {level: 'low', free: 4 * GIB}},
    ])

  async function ticked(free: number) {
    disks.set('/user-data', {free, total: BIG})
    const before = published.length
    await Promise.all(ticks.map(async tick => tick()))

    return published.slice(before)
  }

  expect(await ticked(4 * GIB)).toEqual([])
  expect(await ticked(3 * GIB)).toEqual([
    {type: 'DISK_SPACE_CHANGED', disk: {level: 'low', free: 3 * GIB}},
  ])
  expect(await ticked(100 * GIB)).toEqual([
    {type: 'DISK_SPACE_CHANGED', disk: {level: 'ok'}},
  ])
})
