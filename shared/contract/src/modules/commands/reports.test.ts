import {expect, it} from 'vitest'

import {CommandSchema} from './main'

function sends(description: string) {
  return CommandSchema.safeParse({
    type: 'reports.send',
    problem: 'none',
    description,
    treeId: null,
    chatOpen: false,
  }).success
}

it('refuses to send a Report with no problem picked when the description holds nothing once cleaned', () => {
  expect(sends('\u0007 \u0000')).toBe(false)
  expect(sends('It froze.')).toBe(true)
})
