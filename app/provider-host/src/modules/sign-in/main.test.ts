import type {SignInUpdate} from '@uz/contract/providers'
import type {DownloadProgress} from '@uz/vendor-program'

import {GIB, MIB} from '@uz/contract/sizes'
import {NotEnoughSpace} from '@uz/vendor-program'
import {expect, it} from 'vitest'

import {createSignIn, getReady} from './main'

const request = {program: null, configDir: '/data/providers/claude'}

async function* downloadUntilAborted(
  signal: AbortSignal
): AsyncGenerator<DownloadProgress> {
  yield {receivedBytes: 0, totalBytes: 1000}

  if (!signal.aborted) {
    await new Promise(resolve => {
      signal.addEventListener('abort', resolve)
    })
  }

  signal.throwIfAborted()
}

it('cancels the download', async () => {
  const signIn = createSignIn<object>(async function* (attempt) {
    const notReady = yield* getReady(
      attempt,
      downloadUntilAborted(attempt.signal),
      'claude'
    )

    if (notReady) yield notReady
  })

  const updates: SignInUpdate[] = []

  for await (const update of signIn.signIn(request)) {
    updates.push(update)

    if (update.type === 'SIGN_IN_STEP' && update.progress) signIn.cancelSignIn()
  }

  expect(updates).toEqual([
    {type: 'SIGN_IN_STEP', step: 'get-ready'},
    {
      type: 'SIGN_IN_STEP',
      step: 'get-ready',
      progress: {receivedBytes: 0, totalBytes: 1000},
    },
    {type: 'SIGN_IN_FINISHED', outcome: 'canceled'},
  ])
})

// oxlint-disable-next-line require-yield -- refused before any progress
async function* refused(): AsyncGenerator<DownloadProgress> {
  throw new NotEnoughSpace(GIB + 200 * MIB, 800 * MIB)
}

it('names the Provider and the space a download needs when the disk is too full', async () => {
  const updates = await Array.fromAsync(
    createSignIn<object>(async function* (attempt) {
      const notReady = yield* getReady(attempt, refused(), 'claude')

      if (notReady) yield notReady
    }).signIn(request)
  )

  expect(updates.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'failed',
    failure: {
      reason: 'no-space',
      message:
        'Downloading Claude needs 1.2 GiB free, with 1 GiB to spare, and only 800 MiB is free. Free up space, then try again.',
    },
  })
})
