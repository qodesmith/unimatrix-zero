import {expect, it} from 'vitest'

import {notReady} from './review-pr-pull.ts'

it.each([
  ['a failed check', 'fail', 'CI failed: Unit tests.'],
  ['a canceled check', 'cancel', 'CI failed: Unit tests.'],
  ['a running check', 'pending', 'CI is still running: Unit tests.'],
] as const)('%s holds the review and says why', (_, bucket, reason) => {
  expect(
    notReady([
      {name: 'Lint', bucket: 'pass'},
      {name: 'Unit tests', bucket},
    ])
  ).toBe(reason)
})

it('a skipped check doesn’t hold it', () => {
  expect(
    notReady([
      {name: 'Lint', bucket: 'pass'},
      {name: 'Vendor bump', bucket: 'skipping'},
    ])
  ).toBeNull()
})

it('a PR no check ran on is held', () => {
  expect(notReady([])).toBe('CI has run no checks on it.')
})
