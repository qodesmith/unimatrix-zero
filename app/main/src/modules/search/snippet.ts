import type {MarkedText, MatchRange} from '@uz/contract/search'

const CONTEXT_BEFORE = 40

const LENGTH = 160

/** Where a line around the first match starts: at a word, near it. */
function lineStart(text: string, first: MatchRange | undefined) {
  if (!first || first.start <= CONTEXT_BEFORE) return 0

  const from = first.start - CONTEXT_BEFORE
  const space = text.slice(from, first.start).search(/\s/u)

  return space === -1 ? from : from + space + 1
}

/** A Reply is Markdown: its bold and code marks read as noise in one line. */
const MARKDOWN_MARKS = /\*\*|__|`/gu

function segment(text: string, marked: boolean) {
  return {
    text: text.replaceAll(MARKDOWN_MARKS, '').replaceAll(/\s+/gu, ' '),
    marked,
  }
}

/** One line of the text around its first match, with every match marked. */
export function snippetOf(text: string, ranges: MatchRange[]): MarkedText {
  const start = lineStart(text, ranges[0])
  const end = Math.min(text.length, start + LENGTH)
  const out: MarkedText = []
  let at = start

  for (const range of ranges) {
    if (range.end <= at || range.start >= end) continue

    if (range.start > at) out.push(segment(text.slice(at, range.start), false))
    out.push(segment(text.slice(Math.max(range.start, at), range.end), true))
    at = range.end
  }

  if (at < end) out.push(segment(text.slice(at, end), false))

  const [first] = out
  const last = out.at(-1)

  if (first) {
    first.text = (start > 0 ? '…' : '') + first.text.trimStart()
  }

  if (last && end < text.length) last.text = `${last.text.trimEnd()}…`

  return out.filter(part => part.text !== '')
}
