import type {Drawn} from './file-kinds'
import type {TextStart} from './preview-queries'
import type {TreeFileDetails} from '@uz/contract/tree-files'

import {codeFence} from '#modules/markdown/main'

import {drawnOf, extensionOf} from './file-kinds'

/** Above this, Shiki would stall the preview. */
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

export function codeMarkdown(language: string, start: TextStart) {
  if (start.shownSize > HIGHLIGHT_LIMIT_BYTES) return null

  return codeFence(language, start.text)
}
