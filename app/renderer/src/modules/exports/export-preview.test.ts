import {expect, it} from 'vitest'

import {previewOf} from './export-preview'

it('gives a short file back whole', () => {
  const markdown = '# Trip\n\nOne line.\n'

  expect(previewOf(markdown)).toBe(markdown)
})

it('cuts a long file at its last whole line under the limit', () => {
  const line = `${'a'.repeat(99)}\n`
  const markdown = `# Trip\n${line.repeat(600)}`

  expect(previewOf(markdown)).toBe(`# Trip\n${line.repeat(499)}`.slice(0, -1))
})

it('cuts a long line after a short one at the limit, without breaking a character', () => {
  const markdown = `# Trip\n\n${'a'.repeat(49_991)}${'😀'.repeat(10)}`

  expect(previewOf(markdown)).toBe(`# Trip\n\n${'a'.repeat(49_991)}`)
})
