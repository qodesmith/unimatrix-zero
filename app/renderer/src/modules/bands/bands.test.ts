import type {Band} from './bands'
import type {ProviderStatus} from '@uz/contract/providers'
import type {DiskSpace} from '@uz/contract/storage'

import {CAPABILITIES} from '#modules/test-providers/main'
import {GIB} from '@uz/contract/sizes'
import {expect, it} from 'vitest'

import {bandOf, wordsOf} from './bands'
import {applyDiskEvent, createDiskStore, dismissLowDisk} from './disk-store'

const account = {email: 'sam@example.com', plan: 'Max'}

function statuses(
  claude: ProviderStatus['status'],
  chatgpt: ProviderStatus['status'] = 'ready'
): ProviderStatus[] {
  return [
    {
      provider: 'claude',
      status: claude,
      account: claude === 'not-connected' ? null : account,
      capabilities: CAPABILITIES.claude,
      sandbox: null,
    },
    {
      provider: 'chatgpt',
      status: chatgpt,
      account: chatgpt === 'not-connected' ? null : account,
      capabilities: CAPABILITIES.chatgpt,
      sandbox: null,
    },
  ]
}

function diskAt(...levels: DiskSpace[]) {
  const store = createDiskStore()

  for (const disk of levels) {
    applyDiskEvent(store, {type: 'DISK_SPACE_CHANGED', disk})
  }

  return store
}

const ok = diskAt().state

const low: DiskSpace = {level: 'low', free: 3 * GIB}

const critical: DiskSpace = {level: 'critical', free: GIB / 2}

it('shows no band while online with every connected Provider ready or starting at launch', () => {
  expect(bandOf(true, statuses('ready', 'starting'), ok)).toBeNull()
  expect(bandOf(true, statuses('not-connected', 'ready'), ok)).toBeNull()
})

it('shows the worst problem only: offline over a sign-in, a sign-in over a restart', () => {
  expect(bandOf(false, statuses('signed-out', 'restarting'), ok)).toEqual({
    kind: 'offline',
  })
  expect(bandOf(true, statuses('restarting', 'signed-out'), ok)).toEqual({
    kind: 'signed-out',
    provider: 'chatgpt',
  })
  expect(bandOf(true, statuses('restarting'), ok)).toEqual({
    kind: 'restarting',
    provider: 'claude',
  })
})

it('puts a sign-in over a critical disk, a critical disk over a restart, and a restart over a low disk', () => {
  expect(bandOf(true, statuses('signed-out'), diskAt(critical).state)).toEqual({
    kind: 'signed-out',
    provider: 'claude',
  })
  expect(bandOf(true, statuses('restarting'), diskAt(critical).state)).toEqual({
    kind: 'critical-disk',
    free: GIB / 2,
  })
  expect(bandOf(true, statuses('restarting'), diskAt(low).state)).toEqual({
    kind: 'restarting',
    provider: 'claude',
  })
  expect(bandOf(true, statuses('ready'), diskAt(low).state)).toEqual({
    kind: 'low-disk',
    free: 3 * GIB,
  })
})

it('hides a dismissed low disk band while the disk stays low, and shows it again once the disk leaves low and comes back', () => {
  const store = diskAt(low)

  dismissLowDisk(store)
  applyDiskEvent(store, {
    type: 'DISK_SPACE_CHANGED',
    disk: {level: 'low', free: 2 * GIB},
  })
  expect(bandOf(true, statuses('ready'), store.state)).toBeNull()

  for (const away of [{level: 'ok'}, critical] satisfies DiskSpace[]) {
    const back = diskAt(low)
    dismissLowDisk(back)
    applyDiskEvent(back, {type: 'DISK_SPACE_CHANGED', disk: away})
    applyDiskEvent(back, {type: 'DISK_SPACE_CHANGED', disk: low})

    expect(bandOf(true, statuses('ready'), back.state)).toEqual({
      kind: 'low-disk',
      free: 3 * GIB,
    })
  }
})

it('keeps a critical disk band when it is dismissed', () => {
  const store = diskAt(critical)

  dismissLowDisk(store)

  expect(bandOf(true, statuses('ready'), store.state)).toEqual({
    kind: 'critical-disk',
    free: GIB / 2,
  })
})

it.each([
  [
    {kind: 'offline'},
    'You’re offline.',
    'Sending waits for the connection. Browsing, search, Exports and Archives still work.',
  ],
  [
    {kind: 'signed-out', provider: 'chatgpt'},
    'ChatGPT needs you to sign in again.',
    'Sign-ins expire every few weeks. Nothing is lost.',
  ],
  [
    {kind: 'restarting', provider: 'claude'},
    'Claude stopped unexpectedly and is starting again.',
    'Sending waits until it’s ready.',
  ],
  [
    {kind: 'low-disk', free: 3 * GIB},
    'Your disk is almost full (3 GiB left).',
    '',
  ],
  [
    {kind: 'critical-disk', free: GIB / 2},
    'Your disk is nearly full (512 MiB left).',
    'Replies keep running, but new Working copies, Archives, restores and downloads wait until you free up space.',
  ],
] satisfies [Band, string, string][])(
  'says what %o means and what to expect',
  (band, headline, detail) => {
    expect(wordsOf(band)).toMatchObject({headline, detail})
  }
)
