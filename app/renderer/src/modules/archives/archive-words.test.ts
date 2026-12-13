import {expect, it} from 'vitest'

import {archiveLine} from './archive-words'

it('says an Archive of everything holds one Tree in the singular', () => {
  expect(archiveLine({kind: 'everything'}, 1)).toBe(
    'Your 1 Tree plus your Settings, in one file you can restore later. Sign-ins are never included.'
  )
})
