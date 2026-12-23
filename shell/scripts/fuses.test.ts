import {getCurrentFuseWire} from '@electron/fuses'
import {expect, it} from 'vitest'

import {FUSES} from './fuses'

function fuseIndexes(keys: string[]) {
  return keys.filter(key => /^\d+$/.test(key))
}

// The tests run under the pinned Electron, so `execPath` is its binary.
it('sets every fuse the pinned Electron has', async () => {
  const wire = await getCurrentFuseWire(process.execPath)

  expect(fuseIndexes(Object.keys(FUSES))).toEqual(
    fuseIndexes(Object.keys(wire))
  )
})
