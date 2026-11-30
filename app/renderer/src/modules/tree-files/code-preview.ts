import type {TextStart} from './preview-queries'

import {codeFence} from '#modules/markdown/main'

import {extensionOf} from './file-kinds'

/** Above this, Shiki would stall the preview. */
export const HIGHLIGHT_LIMIT_BYTES = 64 * 1024

export function codeMarkdown(path: string, start: TextStart): string | null {
  if (start.shownSize > HIGHLIGHT_LIMIT_BYTES) return null

  return codeFence(extensionOf(path), start.text)
}
