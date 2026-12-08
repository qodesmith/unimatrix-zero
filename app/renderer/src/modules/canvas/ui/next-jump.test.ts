import {expect, it} from 'vitest'

import {nextJump} from './next-jump'

it('jumps to each streaming Reply in turn, then back to the first', () => {
  const ids = ['R2', 'R3']

  expect(nextJump(ids, null)).toBe('R2')
  expect(nextJump(ids, 'R2')).toBe('R3')
  expect(nextJump(ids, 'R3')).toBe('R2')
})
