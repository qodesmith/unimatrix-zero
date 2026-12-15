import {MIB} from '@uz/contract/sizes'
import {expect, it} from 'vitest'

import {howToFix} from './snapshots-words'

it('says to check the internet connection when the app’s git failed to download', () => {
  expect(howToFix({type: 'SNAPSHOTS_DOWNLOAD_FAILED'})).toBe(
    'Check your internet connection, then try again.'
  )
})

it('says how much space the app’s git download needs and to free some when the disk is full', () => {
  expect(
    howToFix({
      type: 'SNAPSHOTS_DOWNLOAD_FAILED',
      noSpace: {bytes: 200 * MIB, free: 800 * MIB},
    })
  ).toBe(
    'Downloading file history needs 1.2 GiB free, with 1 GiB to spare, and only 800 MiB is free. Free up space, then try again.'
  )
})
