import type {TextStart} from './preview-queries'

import {isCodeLanguage} from '#modules/markdown/main'

import {extensionOf} from './file-kinds'

/** Above this, Shiki would stall the preview. */
export const HIGHLIGHT_LIMIT_BYTES = 64 * 1024

function fenceFor(text: string) {
  const runs = text.match(/`+/gu) ?? []
  const longest = Math.max(0, ...runs.map(run => run.length))

  return '`'.repeat(Math.max(3, longest + 1))
}

/** `null` when the start stays plain text. */
export function codeMarkdown(path: string, start: TextStart): string | null {
  const language = extensionOf(path)

  if (!isCodeLanguage(language) || start.shownSize > HIGHLIGHT_LIMIT_BYTES) {
    return null
  }

  const fence = fenceFor(start.text)

  return `${fence}${language}\n${start.text}\n${fence}`
}
