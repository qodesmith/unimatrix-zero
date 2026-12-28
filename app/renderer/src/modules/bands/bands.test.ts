import type {ReportFor} from '#modules/reports/main'
import type {Band} from './bands'
import type {DiskState} from './disk-store'
import type {Crash} from '@uz/contract/diagnostics'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderId, ProviderStatus} from '@uz/contract/providers'
import type {DiskSpace} from '@uz/contract/storage'
import type {Update, UpdateFailure} from '@uz/contract/updates'

import {CAPABILITIES} from '#modules/test-providers/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {GIB} from '@uz/contract/sizes'
import {expect, it} from 'vitest'

import {bandOf as worstBand, wordsOf} from './bands'
import {applyCrashEvent, createCrashStore} from './crash-store'
import {applyDiskEvent, createDiskStore, dismissLowDisk} from './disk-store'

const account = {email: 'sam@example.com', plan: 'Max'}

function statusOf(
  provider: ProviderId,
  status: ProviderStatus['status']
): ProviderStatus {
  return {
    provider,
    status,
    account: status === 'not-connected' ? null : account,
    capabilities: CAPABILITIES[provider],
    sandbox: null,
    signedOutBy: status === 'signed-out' ? 'expiry' : null,
    program: null,
  }
}

function statuses(
  claude: ProviderStatus['status'],
  chatgpt: ProviderStatus['status'] = 'ready'
): ProviderStatus[] {
  return [statusOf('claude', claude), statusOf('chatgpt', chatgpt)]
}

function withClaude(
  changes: Partial<ProviderStatus>,
  chatgpt: ProviderStatus['status'] = 'ready'
): ProviderStatus[] {
  return [
    {...statusOf('claude', 'ready'), ...changes},
    statusOf('chatgpt', chatgpt),
  ]
}

const failedUpdate: Update = {
  status: 'failed',
  version: '1.9.0',
  failure: {reason: 'unfinished', noSpace: null},
}

function bandOf(
  online: boolean,
  providers: ProviderStatus[],
  disk: DiskState,
  crash: Crash | null,
  update: Update = {status: 'none'}
) {
  return worstBand(online, providers, disk, crash, update)
}

const wontStart = {program: {state: 'wont-start'}} as const

function diskAt(...levels: DiskSpace[]) {
  const store = createDiskStore()

  for (const disk of levels) {
    applyDiskEvent(store, {type: 'DISK_SPACE_CHANGED', disk})
  }

  return store
}

const ok = diskAt().state

const launched = fromPartial<Extract<AppEvent, {type: 'SNAPSHOT'}>>({
  type: 'SNAPSHOT',
  disk: {level: 'ok'},
})

const low: DiskSpace = {level: 'low', free: 3 * GIB}

const critical: DiskSpace = {level: 'critical', free: GIB / 2}

it('shows no band while online with every connected Provider ready or starting at launch', () => {
  expect(bandOf(true, statuses('ready', 'starting'), ok, null)).toBeNull()
  expect(bandOf(true, statuses('not-connected', 'ready'), ok, null)).toBeNull()
})

it('shows the worst problem only: offline over a sign-in, a sign-in over a restart', () => {
  expect(bandOf(false, statuses('signed-out', 'restarting'), ok, null)).toEqual(
    {
      kind: 'offline',
    }
  )
  expect(bandOf(true, statuses('restarting', 'signed-out'), ok, null)).toEqual({
    kind: 'signed-out',
    provider: 'chatgpt',
  })
  expect(bandOf(true, statuses('restarting'), ok, null)).toEqual({
    kind: 'restarting',
    provider: 'claude',
  })
})

it('puts a sign-in over a critical disk, a critical disk over a restart, and a restart over a low disk', () => {
  expect(
    bandOf(true, statuses('signed-out'), diskAt(critical).state, null)
  ).toEqual({
    kind: 'signed-out',
    provider: 'claude',
  })
  expect(
    bandOf(true, statuses('restarting'), diskAt(critical).state, null)
  ).toEqual({
    kind: 'critical-disk',
    free: GIB / 2,
  })
  expect(bandOf(true, statuses('restarting'), diskAt(low).state, null)).toEqual(
    {
      kind: 'restarting',
      provider: 'claude',
    }
  )
  expect(bandOf(true, statuses('ready'), diskAt(low).state, null)).toEqual({
    kind: 'low-disk',
    free: 3 * GIB,
  })
})

it('shows a crash first, over offline, and the next worst band once the crash is dismissed', () => {
  const crash = createCrashStore()

  applyCrashEvent(crash, {
    ...launched,
    crash: {process: 'renderer', reported: null, fixedIn: null},
  })
  expect(bandOf(false, statuses('signed-out'), ok, crash.state)).toEqual({
    kind: 'crash',
    process: 'renderer',
    reported: null,
    fixedIn: null,
  })

  applyCrashEvent(crash, {type: 'CRASH_CHANGED', crash: null})
  expect(bandOf(false, statuses('signed-out'), ok, crash.state)).toEqual({
    kind: 'offline',
  })
})

it('shows no band for a Provider the user signed out of on purpose', () => {
  expect(
    bandOf(
      true,
      withClaude({status: 'signed-out', signedOutBy: 'user'}),
      ok,
      null
    )
  ).toBeNull()
})

it('puts offline and an expired sign-in over a program that won’t start, and that over a critical disk', () => {
  expect(bandOf(false, withClaude(wontStart), ok, null)).toEqual({
    kind: 'offline',
  })
  expect(bandOf(true, withClaude(wontStart, 'signed-out'), ok, null)).toEqual({
    kind: 'signed-out',
    provider: 'chatgpt',
  })
  expect(
    bandOf(true, withClaude(wontStart), diskAt(critical).state, null)
  ).toEqual({
    kind: 'wont-start',
    provider: 'claude',
  })
  expect(
    bandOf(true, withClaude({status: 'failed'}), diskAt(critical).state, null)
  ).toEqual({kind: 'host-failed', provider: 'claude'})
})

it('names the program’s trouble rather than its host failing once its restarts ran out', () => {
  expect(
    bandOf(
      true,
      withClaude({
        status: 'failed',
        program: {state: 'downloading', progress: null},
      }),
      ok,
      null
    )
  ).toEqual({kind: 'downloading', provider: 'claude', percent: 0})
})

it.each([
  [null, 0],
  [{receivedBytes: 512, totalBytes: 1024}, 50],
  [{receivedBytes: 999, totalBytes: 1000}, 99],
  [{receivedBytes: 0, totalBytes: 0}, 0],
] as const)(
  'counts a download with progress %o as %i%%',
  (progress, percent) => {
    expect(
      bandOf(
        true,
        withClaude({program: {state: 'downloading', progress}}),
        ok,
        null
      )
    ).toEqual({kind: 'downloading', provider: 'claude', percent})
  }
)

it.each([
  [{state: 'download-failed', message: 'ECONNRESET'}, 'download-failed'],
  [{state: 'still-wont-start'}, 'still-wont-start'],
] as const)('shows a program in %o as %s', (program, kind) => {
  expect(bandOf(true, withClaude({program}), ok, null)).toEqual({
    kind,
    provider: 'claude',
  })
})

it('hides a dismissed low disk band while the disk stays low, and shows it again once the disk leaves low and comes back', () => {
  const store = diskAt(low)

  dismissLowDisk(store)
  applyDiskEvent(store, {
    type: 'DISK_SPACE_CHANGED',
    disk: {level: 'low', free: 2 * GIB},
  })
  expect(bandOf(true, statuses('ready'), store.state, null)).toBeNull()

  for (const away of [{level: 'ok'}, critical] satisfies DiskSpace[]) {
    const back = diskAt(low)
    dismissLowDisk(back)
    applyDiskEvent(back, {type: 'DISK_SPACE_CHANGED', disk: away})
    applyDiskEvent(back, {type: 'DISK_SPACE_CHANGED', disk: low})

    expect(bandOf(true, statuses('ready'), back.state, null)).toEqual({
      kind: 'low-disk',
      free: 3 * GIB,
    })
  }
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
    'Your disk is almost full (512 MiB left).',
    'Replies keep running, but anything that needs more room on it is refused until you free up space.',
  ],
] satisfies [Band, string, string][])(
  'says what %o means and what to expect',
  (band, headline, detail) => {
    expect(wordsOf(band)).toMatchObject({headline, detail})
  }
)

it.each([
  [
    {kind: 'wont-start', provider: 'claude'},
    'Claude couldn’t start.',
    'Its files are missing or damaged. Your Trees are safe.',
    'claude',
  ],
  [
    {kind: 'host-failed', provider: 'chatgpt'},
    'ChatGPT stopped unexpectedly and couldn’t start again.',
    'A fresh download usually fixes this. Your Trees are safe.',
    'chatgpt',
  ],
  [
    {kind: 'downloading', provider: 'claude', percent: 42},
    'Downloading Claude… 42%',
    'Sending waits until it’s ready.',
    null,
  ],
  [
    {kind: 'download-failed', provider: 'claude'},
    'Claude didn’t finish downloading.',
    'Check your connection and try again. Your Trees are safe.',
    'claude',
  ],
  [
    {kind: 'still-wont-start', provider: 'claude'},
    'Claude still couldn’t start after a fresh download.',
    'Please report this problem so it can be fixed. Your Trees are safe.',
    null,
  ],
  [
    {kind: 'crash', process: 'renderer', reported: null, fixedIn: null},
    'The window stopped unexpectedly and was reloaded.',
    'Your Trees are safe.',
    null,
  ],
  [
    {kind: 'crash', process: 'main', reported: null, fixedIn: null},
    'Unimatrix Zero quit unexpectedly last time.',
    'Your Trees are safe.',
    null,
  ],
  [{kind: 'offline'}, 'You’re offline.', expect.any(String), null],
] satisfies [Band, string, unknown, ProviderId | null][])(
  'says what %o means, offering to download the program again: %s %s %s',
  (band, headline, detail, downloadAgain) => {
    expect(wordsOf(band)).toMatchObject({headline, detail, downloadAgain})
  }
)

it.each([
  [
    {kind: 'crash', process: 'renderer', reported: null, fixedIn: null},
    {kind: 'crash', process: 'renderer'},
  ],
  [
    {kind: 'crash', process: 'main', reported: null, fixedIn: null},
    {kind: 'crash', process: 'main'},
  ],
  [
    {kind: 'still-wont-start', provider: 'chatgpt'},
    {kind: 'still-wont-start', provider: 'chatgpt'},
  ],
  [{kind: 'host-failed', provider: 'chatgpt'}, null],
] satisfies [Band, ReportFor | null][])(
  'offers to report %o as a problem about %o',
  (band, report) => {
    expect(wordsOf(band).report).toEqual(report)
  }
)

it('shows a failed update over low disk space, and under a Provider that is restarting', () => {
  expect(
    bandOf(true, statuses('ready'), diskAt(low).state, null, failedUpdate)
  ).toEqual({kind: 'update-failed', failure: failedUpdate.failure})
  expect(
    bandOf(true, statuses('restarting'), ok, null, failedUpdate)
  ).toMatchObject({kind: 'restarting'})
})

it('says why the update that fixes a crash failed, in place of the crash', () => {
  const crash = {process: 'main', reported: null} as const

  expect(
    bandOf(
      true,
      statuses('ready'),
      ok,
      {...crash, fixedIn: '1.9.0'},
      failedUpdate
    )
  ).toEqual({kind: 'update-failed', failure: failedUpdate.failure})
  expect(
    bandOf(true, statuses('ready'), ok, {...crash, fixedIn: null}, failedUpdate)
  ).toMatchObject({kind: 'crash'})
})

function failedWords(failure: UpdateFailure) {
  const {headline, detail} = wordsOf({kind: 'update-failed', failure})

  return `${headline} ${detail}`
}

it('says how an update failed, that the app still works, and what to do', () => {
  expect(failedWords({reason: 'unfinished', noSpace: null})).toBe(
    'The update didn’t finish downloading. The version you have still works. Check your connection and try again.'
  )
  expect(
    failedWords({reason: 'unfinished', noSpace: {bytes: GIB, free: GIB / 2}})
  ).toBe(
    'The update didn’t finish downloading. The version you have still works. The update needs 2 GiB free, with 1 GiB to spare, and only 512 MiB is free. Free up some space and try again.'
  )
  expect(failedWords({reason: 'unverified'})).toBe(
    'The update didn’t pass its safety check. The version you have still works.'
  )
})

it('offers no Report for a crash already reported or fixed in a newer version, and says which', () => {
  const crashed = {kind: 'crash', process: 'main'} as const

  expect(wordsOf({...crashed, reported: 57, fixedIn: null})).toMatchObject({
    detail: 'Your Trees are safe. You’ve reported this before (#57).',
    report: null,
  })
  expect(wordsOf({...crashed, reported: 57, fixedIn: '1.9.0'})).toMatchObject({
    detail: 'Your Trees are safe. This is fixed in version 1.9.0.',
    report: null,
  })
})
