import {expect, it} from 'vitest'

import {partsLine} from './parts-line'

it('says how many parts are read at once only when it’s more than one', () => {
  expect(partsLine({read: 3, parts: 7, atOnce: 2, combining: false})).toBe(
    '3 of 7 parts read, 2 at a time'
  )
  expect(partsLine({read: 6, parts: 7, atOnce: 1, combining: false})).toBe(
    '6 of 7 parts read'
  )
})
