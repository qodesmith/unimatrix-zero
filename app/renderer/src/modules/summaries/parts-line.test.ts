import {expect, it} from 'vitest'

import {partsLine, partsShown, readsLine} from './parts-line'

it('says how many parts are read at once only when it’s more than one', () => {
  expect(partsLine({read: 3, parts: 7, atOnce: 2, combining: false})).toBe(
    '3 of 7 parts read, 2 at a time'
  )
  expect(partsLine({read: 6, parts: 7, atOnce: 1, combining: false})).toBe(
    '6 of 7 parts read'
  )
})

it('says how much the plan reads, naming its parts only when there is more than one', () => {
  expect(readsLine({tokens: 12_000, parts: 4})).toBe(
    'Reads ~12.0k tokens, in 4 parts.'
  )
  expect(readsLine({tokens: 12_000, parts: 1})).toBe('Reads ~12.0k tokens.')
})

it('shows the parts read only for a run read in more than one part', () => {
  const progress = {read: 0, atOnce: 1, combining: false}

  expect(partsShown({...progress, parts: 2})).toBe(true)
  expect(partsShown({...progress, parts: 1})).toBe(false)
})
