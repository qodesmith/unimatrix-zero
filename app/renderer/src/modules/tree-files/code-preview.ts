import type {Drawn} from './file-kinds'
import type {TextStart} from './preview-queries'
import type {TreeFileDetails} from '@uz/contract/tree-files'

import {codeFence} from '#modules/markdown/main'

import {drawnOf, extensionOf} from './file-kinds'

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

/** The part of a long Markdown file that is drawn, up to its last whole line. */
export function markdownStart(start: TextStart): TextStart {
  if (start.shownSize <= MARKDOWN_LIMIT_BYTES) return start

  const bytes = new TextEncoder().encode(start.text)
  const line = bytes.lastIndexOf(0x0a, MARKDOWN_LIMIT_BYTES)
  const shown = bytes.subarray(0, line > 0 ? line : MARKDOWN_LIMIT_BYTES)

  return {
    // `stream` leaves out a character the limit cut in two.
    text: new TextDecoder().decode(shown, {stream: true}),
    shownSize: shown.length,
  }
}

export function codeMarkdown(language: string, start: TextStart) {
  if (start.shownSize > HIGHLIGHT_LIMIT_BYTES) return null

  return codeFence(language, start.text)
}
