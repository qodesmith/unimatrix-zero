import {getCurrentFuseWire} from '@electron/fuses'
import {expect, it} from 'vitest'

import {FUSES} from './fuses'

function fuseIndexes(keys: string[]) {
  return keys.filter(key => /^\d+$/.test(key))
}

// The tests run under the pinned Electron, so an upgrade that adds a fuse goes
// red here before a package build would (ADR 0014).
it('sets every fuse the pinned Electron has', async () => {
  const wire = await getCurrentFuseWire(process.execPath)

  expect(fuseIndexes(Object.keys(FUSES))).toEqual(
    fuseIndexes(Object.keys(wire))
  )
})
