import type {MarkedText, MatchRange} from '@uz/contract/search'

/** The whole text, split at each match. */
export function markedText(text: string, ranges: MatchRange[]): MarkedText {
  const out: MarkedText = []
  let at = 0

  for (const {start, end} of ranges) {
    if (start > at) out.push({text: text.slice(at, start), marked: false})
    out.push({text: text.slice(start, end), marked: true})
    at = end
  }

  if (at < text.length) out.push({text: text.slice(at), marked: false})

  return out
}
