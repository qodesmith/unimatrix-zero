import type {TreeFileDetails} from '@uz/contract/tree-files'

import {expect, it} from 'vitest'

import {
  HIGHLIGHT_LIMIT_BYTES,
  codeMarkdown,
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
