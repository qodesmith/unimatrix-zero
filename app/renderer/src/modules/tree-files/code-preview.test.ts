import type {TreeFileDetails} from '@uz/contract/tree-files'

import {describe, expect, it} from 'vitest'

import {
  codeMarkdown,
  HIGHLIGHT_LIMIT_BYTES,
  markdownStart,
  sourceLanguage,
} from './code-preview'
import {drawnOf} from './file-kinds'

it('highlights a code file whose start is exactly the cap', () => {
  expect(
    codeMarkdown('ts', {text: 'let a = 1', shownSize: HIGHLIGHT_LIMIT_BYTES})
  ).toBe('```ts\nlet a = 1\n```')
})

it('leaves a code file whose start is one byte past the cap unhighlighted', () => {
  expect(
    codeMarkdown('ts', {
      text: 'let a = 1',
      shownSize: HIGHLIGHT_LIMIT_BYTES + 1,
    })
  ).toBeNull()
})

it.each([
  ['plan.md', 'markdown', 'markdown', 'md'],
  ['people.csv', 'csv', 'csv', 'csv'],
  ['site/index.html', 'html', 'html', 'html'],
  ['art/logo.svg', 'image', 'svg', 'xml'],
  ['flow.mmd', 'text', 'mermaid', 'mmd'],
] as const)(
  'draws %s, whose preview is %s, as %s, with its Source highlighted as %s',
  (path, preview, drawn, language) => {
    const file: Pick<TreeFileDetails, 'path' | 'preview'> = {path, preview}

    expect(drawnOf(file)).toBe(drawn)
    expect(sourceLanguage(file)).toBe(language)
  }
)

it.each([
  ['src/main.ts', 'text'],
  ['photo.png', 'image'],
] as const)('gives %s, whose preview is %s, no drawn view', (path, preview) => {
  expect(drawnOf({path, preview})).toBeNull()
})

describe('markdownStart', () => {
  it('cuts a long file at its last whole line, and leaves a short one alone', () => {
    const line = `${'é'.repeat(50)}\n`
    const text = line.repeat(1000)
    const size = new TextEncoder().encode(text).length
    const {text: shown, shownSize} = markdownStart({text, shownSize: size})

    expect(shown).toBe(line.repeat(648).slice(0, -1))
    expect(shownSize).toBe(65_447)

    const short = {text: line, shownSize: 101}
    expect(markdownStart(short)).toBe(short)
  })

  it('cuts one long line without breaking a character', () => {
    const text = `a${'é'.repeat(40_000)}`
    const {text: shown} = markdownStart({text, shownSize: 80_001})

    expect(shown).toBe(`a${'é'.repeat(32_767)}`)
  })

  it('cuts a long line after a short one at the limit', () => {
    const text = `# Trip\n\n${'x'.repeat(90_000)}`

    expect(markdownStart({text, shownSize: 90_008})).toEqual({
      text: `# Trip\n\n${'x'.repeat(65_528)}`,
      shownSize: 65_536,
    })
  })
})
