import type {Drawn} from './file-kinds'
import type {TextStart} from './text-start'
import type {TreeFileDetails} from '@uz/contract/tree-files'

import {codeFence} from '#modules/markdown/main'

import {drawnOf, extensionOf} from './file-kinds'
import {textStart} from './text-start'

export const HIGHLIGHT_LIMIT_BYTES = 64 * 1024

/** Streamdown draws every `mermaid` block, so Mermaid's text goes as `mmd`. */
const SOURCE_LANGUAGES: Partial<Record<Drawn, string>> = {
  html: 'html',
  svg: 'xml',
  mermaid: 'mmd',
}

export function sourceLanguage(
  file: Pick<TreeFileDetails, 'path' | 'preview'>
) {
  const drawn = drawnOf(file)

  return (drawn && SOURCE_LANGUAGES[drawn]) ?? extensionOf(file.path)
}

const MARKDOWN_LIMIT_BYTES = 64 * 1024

export function markdownStart(start: TextStart): TextStart {
  if (start.shownSize <= MARKDOWN_LIMIT_BYTES) return start

  return textStart(new TextEncoder().encode(start.text), MARKDOWN_LIMIT_BYTES)
}

export function codeMarkdown(language: string, start: TextStart) {
  if (start.shownSize > HIGHLIGHT_LIMIT_BYTES) return null

  return codeFence(language, start.text)
}
