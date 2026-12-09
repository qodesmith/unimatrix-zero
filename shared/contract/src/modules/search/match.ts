/**
 * Splits text into words the way the index's `unicode61` tokenizer does, so a
 * word marked on screen is one the index matched.
 */
const NOT_WORD = /[^\p{L}\p{N}\p{Co}]+/u

const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}\\p{Co}])'

/** The index splits Chinese and Japanese into no words, so these scan instead. */
const NO_SPACES_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

const SHORTEST_INDEXED_QUERY = 3

export interface ParsedQuery {
  /** `prefix`: each word starts a word. `anywhere`: each word appears anywhere. */
  mode: 'prefix' | 'anywhere'
  terms: string[]
}

export interface MatchRange {
  start: number
  end: number
}

function fold(text: string) {
  return text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase()
}

/** Null when nothing in the query can match. */
export function parseQuery(query: string): ParsedQuery | null {
  const trimmed = query.trim()

  const anywhere =
    [...new Intl.Segmenter().segment(trimmed)].length <
      SHORTEST_INDEXED_QUERY || NO_SPACES_SCRIPT.test(trimmed)

  const terms = anywhere ? trimmed.split(/\s+/u) : fold(trimmed).split(NOT_WORD)

  const kept = [...new Set(terms.filter(term => term !== ''))]

  return kept.length === 0
    ? null
    : {mode: anywhere ? 'anywhere' : 'prefix', terms: kept}
}

/** The folded text, and for each of its code units the original range. */
function folded(text: string) {
  let out = ''
  const starts: number[] = []
  const ends: number[] = []
  let index = 0

  for (const char of text) {
    const next = index + char.length
    const piece = fold(char)

    if (piece === '' && ends.length > 0) {
      ends[ends.length - 1] = next
    }

    starts.push(...Array.from(piece, () => index))
    ends.push(...Array.from(piece, () => next))

    out += piece
    index = next
  }

  return {out, starts, ends}
}

function escaped(term: string) {
  return term.replaceAll(/[$()*+.?[\\\]^{|}]/gu, '\\$&')
}

function merged(ranges: MatchRange[]) {
  const sorted = ranges.toSorted((a, b) => a.start - b.start)
  const out: MatchRange[] = []

  for (const range of sorted) {
    const last = out.at(-1)

    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end)
    } else {
      out.push({...range})
    }
  }

  return out
}

/** Lowercases only A to Z, as `LIKE` does, so offsets stay the same. */
function asciiLowered(text: string) {
  return text.replaceAll(/[A-Z]/gu, char => char.toLowerCase())
}

/** The scan matches each term as typed, so marks never fold accents or kana. */
function scanRanges(text: string, terms: string[]) {
  const lowered = asciiLowered(text)

  return terms.flatMap(term =>
    Array.from(
      lowered.matchAll(new RegExp(escaped(asciiLowered(term)), 'gu')),
      found => ({start: found.index, end: found.index + found[0].length})
    )
  )
}

/** Every place a word of the query matches, in order and never overlapping. */
export function findMatches(text: string, query: ParsedQuery): MatchRange[] {
  if (query.mode === 'anywhere') return merged(scanRanges(text, query.terms))

  const {out, starts, ends} = folded(text)
  const ranges: MatchRange[] = []

  for (const term of query.terms) {
    for (const found of out.matchAll(
      new RegExp(NOT_WORD_BEFORE + escaped(fold(term)), 'gu')
    )) {
      const start = starts[found.index]
      const end = ends[found.index + found[0].length - 1]

      if (start !== undefined && end !== undefined) ranges.push({start, end})
    }
  }

  return merged(ranges)
}
