import {describe, expect, it} from 'vitest'

import {formatSize, GIB, MIB, notEnoughSpaceFor} from './main'

describe('formatSize', () => {
  it('says a value of 10 or more as a whole number', () => {
    expect(formatSize(19_293_799)).toBe('18 MiB')
  })
})

describe('notEnoughSpaceFor', () => {
  it('leaves out the spare GiB when the write is too small to show above it', () => {
    expect(notEnoughSpaceFor('Sending this Prompt', 7, 800 * MIB)).toBe(
      'Sending this Prompt needs 1 GiB free, and only 800 MiB is free'
    )
  })

  it('says the spare GiB when the write shows above it', () => {
    expect(notEnoughSpaceFor('Restoring this Archive', 3 * GIB, 2 * GIB)).toBe(
      'Restoring this Archive needs 4 GiB free, with 1 GiB to spare, and only 2 GiB is free'
    )
  })
})
