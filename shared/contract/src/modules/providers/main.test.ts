import type {EmptyDrives} from './main'

import {expect, it} from 'vitest'

import {emptyDrivesSentence, modelName} from './main'

it('names a Model by its id when its Provider doesn’t list it', () => {
  const opus = {
    id: 'opus',
    name: 'Opus',
    isDefault: true,
    resolvesTo: 'opus-4-7',
    needsAppUpdate: false,
  }

  expect(modelName([opus], 'sonnet-3')).toBe('sonnet-3')
})

it.each<[EmptyDrives, string]>([
  [['D:'], 'Drive D: has nothing in it'],
  [['D:', 'E:'], 'Drives D: and E: have nothing in them'],
  [['D:', 'E:', 'F:'], 'Drives D:, E: and F: have nothing in them'],
])('says %j has nothing in it', (emptyDrives, sentence) => {
  expect(emptyDrivesSentence(emptyDrives)).toBe(sentence)
})
