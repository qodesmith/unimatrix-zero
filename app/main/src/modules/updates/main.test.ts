import type {Found} from './main'
import type {Update} from '@uz/contract/updates'

import {UnverifiedUpdate} from '@uz/app-bundle/download'
import {NotEnoughSpace, ProgramMismatch} from '@uz/vendor-program'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {createUpdates} from './main'

beforeEach(() => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function setUp(download: () => Promise<void> = async () => undefined) {
  let on = true
  let complete = true
  let tick: (() => void) | null = null
  const changes: Update[] = []
  const restart = vi.fn<() => void>()

  const find = vi.fn<() => Promise<Found>>(async () => ({
    update: {version: '1.1.0', download, hasPrograms: async () => complete},
    needsReinstall: false,
  }))

  const updates = createUpdates({
    find,
    checksOn: () => on,
    onChange: update => changes.push(update),
    restart,
    every: (_ms, run) => {
      tick = run
    },
  })

  return {
    updates,
    changes,
    restart,
    find,
    tick: () => tick?.(),
    connectProvider: () => {
      complete = false
    },
    turnChecks: (checks: boolean) => {
      on = checks
    },
  }
}

it('checks on launch and at each interval only while update checks are on, and on Check now either way', async () => {
  const {updates, find, tick, turnChecks} = setUp()

  turnChecks(false)
  updates.start()
  tick()
  expect(find).not.toHaveBeenCalled()

  await expect(updates.check()).resolves.toEqual({
    outcome: 'found',
  })
  turnChecks(true)
  tick()
  expect(find).toHaveBeenCalledTimes(2)
  updates.start()
  expect(find).toHaveBeenCalledTimes(3)
})

it('downloads only once asked, and restarts only once the update is ready', async () => {
  const download = vi.fn<() => Promise<void>>(async () => undefined)
  const {updates, restart} = setUp(download)
  await updates.check()
  await updates.restart()

  expect(download).not.toHaveBeenCalled()
  expect(restart).not.toHaveBeenCalled()

  updates.download()
  await expect.poll(() => updates.current().status).toBe('ready')
  await updates.restart()

  expect(restart).toHaveBeenCalledOnce()
})

it.each([
  [new ProgramMismatch('changed'), {reason: 'unverified'}],
  [new UnverifiedUpdate('tampered'), {reason: 'unverified'}],
  [
    new NotEnoughSpace(10, 5),
    {reason: 'unfinished', noSpace: {bytes: 10, free: 5}},
  ],
])('says why a download failed: %s', async (error, failure) => {
  const {updates} = setUp(async () => {
    throw error
  })

  await updates.check()
  updates.download()

  await expect
    .poll(() => updates.current())
    .toEqual({status: 'failed', version: '1.1.0', failure})
})

it('says what to do when Check now can’t check', async () => {
  const {updates, find} = setUp()
  find.mockRejectedValue(new Error('offline'))

  await expect(updates.check()).rejects.toThrow(
    'Couldn’t check for updates. Check your connection and try again.'
  )
})

it('gets a Provider’s program first when it was connected after the download', async () => {
  const download = vi.fn<() => Promise<void>>(async () => undefined)
  const {updates, restart, connectProvider} = setUp(download)
  await updates.check()
  updates.download()
  await expect.poll(() => updates.current().status).toBe('ready')

  connectProvider()
  await updates.restart()

  expect(restart).not.toHaveBeenCalled()
  expect(download).toHaveBeenCalledTimes(2)
  await expect.poll(() => updates.current().status).toBe('ready')
})

it('sends the user to the download page when the manifest itself doesn’t verify', async () => {
  const {updates, find} = setUp()
  find.mockRejectedValue(new UnverifiedUpdate('changed'))

  await expect(updates.check()).rejects.toThrow(
    'This update couldn’t be verified. Reinstall from unimatrixzero.dev.'
  )
})
