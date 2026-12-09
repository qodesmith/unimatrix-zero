import {expect, it} from 'vitest'

import {deleteTreeWords} from './delete-tree-words'

it('says the linked folder stays when the Tree has one', () => {
  expect(deleteTreeWords(1, true)).toEqual({
    title: 'Delete Tree?',
    description:
      'This Tree will be permanently deleted. This can’t be undone. The linked folder stays where it is, untouched.',
  })
})

it('says nothing of a folder when the Tree has none linked', () => {
  expect(deleteTreeWords(1, false).description).toBe(
    'This Tree will be permanently deleted. This can’t be undone.'
  )
})

it('names how many Trees it deletes, and says their linked folders stay', () => {
  expect(deleteTreeWords(3, true)).toEqual({
    title: 'Delete 3 Trees?',
    description:
      'These 3 Trees will be permanently deleted. This can’t be undone. Linked folders stay where they are, untouched.',
  })
})
