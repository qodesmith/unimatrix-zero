import {expect, it} from 'vitest'

import {modelName} from './main'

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
