import {COMPACTION_THRESHOLD} from '@uz/contract/settings'
import {expect, it} from 'vitest'

import {thresholdOf, typedThreshold} from './threshold'

it('clamps a typed threshold to the Provider’s range, the top of it saving as unset', () => {
  const range = COMPACTION_THRESHOLD.chatgpt

  expect(thresholdOf(5, range)).toBe(20_000)
  expect(thresholdOf(99_999_999, range)).toBeNull()
})

it('reads a typed threshold with its commas, and nothing from an empty box', () => {
  expect(typedThreshold('300,000')).toBe(300_000)
  expect(typedThreshold('')).toBeNull()
})
