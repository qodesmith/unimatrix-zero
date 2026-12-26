import {expect, it} from 'vitest'

import {lensesFor} from './review-pr-lenses.ts'

it.each([
  ['a doc', 'README.md', []],
  ['a script', 'scripts/dev.ts', []],
  ['main', 'app/main/src/modules/hub/main.ts', ['performance']],
  ['a test of main', 'app/main/src/modules/hub/main.test.ts', []],
  [
    'a store in the window',
    'app/renderer/src/modules/trees/main.ts',
    ['interface', 'performance'],
  ],
  [
    'a component',
    'app/renderer/src/modules/trees/ui/Tree.tsx',
    ['interface', 'performance', 'accessibility'],
  ],
])('a change to %s gets the lenses it needs', (_, file, extra) => {
  expect(lensesFor([file])).toEqual(['correctness', 'design', ...extra])
})
