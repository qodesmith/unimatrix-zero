import type {OutlineBranch} from '#modules/exports/main'
import type {OneShotFork} from '@uz/contract/host'

import {outlineUnits} from '#modules/exports/main'

export interface PlannedPart {
  /** Empty for a fork, which reads the Reply's own session instead. */
  text: string
  /** The part whose summary this one reads first. */
  parent: number | null
  /** How many Forks lie above the Branch it reads. */
  depth: number
  /** The outline's name for the Branch it reads, such as `1.2`. */
  branch: string | null
  fork?: OneShotFork
}

export interface ReadingPlan {
  /** In Tree order, the order the combining pass reads them in. */
  parts: PlannedPart[]
  tokens: number
  forksSession: boolean
}

const CHARACTERS_PER_TOKEN = 4

const BETWEEN = '\n\n'

export const FALLBACK_CONTEXT_WINDOW = 200_000

function estimateTokens(text: string) {
  return Math.ceil(text.length / CHARACTERS_PER_TOKEN)
}

/** Half the window: the rest is room for setup, the prompt and the answer. */
export function partBudget(contextWindow: number) {
  return Math.floor(contextWindow / 2)
}

function joined(units: string[]) {
  return units.join(BETWEEN)
}

/**
 * Where to cut `text` so the piece before stays within `room`, at a space if
 * one is near.
 */
function cutAt(text: string, room: number) {
  const space = text.slice(0, room + 1).search(/\s\S*$/)

  return space > 0 ? space : room
}

/** Packs units in order, keeping each whole unless it alone is too big. */
function chunked(units: string[], budget: number) {
  const limit = budget * CHARACTERS_PER_TOKEN
  const chunks: string[] = []
  let current = ''

  function room() {
    return current === '' ? limit : limit - current.length - BETWEEN.length
  }

  function add(text: string) {
    current = current === '' ? text : `${current}${BETWEEN}${text}`
  }

  function flush() {
    if (current !== '') chunks.push(current)

    current = ''
  }

  for (const unit of units) {
    if (unit.length > room() && unit.length <= limit) flush()

    let rest = unit

    while (rest.length > room()) {
      if (room() <= 0) {
        flush()
        continue
      }

      const cut = cutAt(rest, room())

      add(rest.slice(0, cut).trimEnd())
      flush()
      rest = rest.slice(cut).trimStart()
    }

    add(rest)
  }

  flush()

  return chunks
}

function tokensOf(parts: PlannedPart[]) {
  return parts.reduce((sum, {text}) => sum + estimateTokens(text), 0)
}

interface Reading {
  parent: number | null
  depth: number
  branch: string | null
}

/** Each chunk reads the summary of the one before it. */
function chain(
  parts: PlannedPart[],
  chunks: string[],
  {parent, depth, branch}: Reading
) {
  let last = parent

  for (const text of chunks) {
    parts.push({text, parent: last, depth, branch})
    last = parts.length - 1
  }

  return last
}

interface ThreadInput {
  /** The Thread's Markdown units: its header, then each Turn. */
  units: string[]
  budget: number
  /** The Reply's own session, when the summary runs on the Reply's own Model. */
  fork: OneShotFork | null
  contextSize: number | null
}

export function planThread({
  units,
  budget,
  fork,
  contextSize,
}: ThreadInput): ReadingPlan {
  if (fork) {
    return {
      parts: [{text: '', parent: null, depth: 0, branch: null, fork}],
      tokens: contextSize ?? estimateTokens(joined(units)),
      forksSession: true,
    }
  }

  const parts: PlannedPart[] = []
  chain(parts, chunked(units, budget), {parent: null, depth: 0, branch: null})

  return {parts, tokens: tokensOf(parts), forksSession: false}
}

/**
 * Cut at Forks: a Branch that fits is one part; one that doesn't reads its
 * Turns down to its Fork in order, then each of its Branches the same way.
 */
export function planTree(root: OutlineBranch, budget: number): ReadingPlan {
  const parts: PlannedPart[] = []

  function read(branch: OutlineBranch, parent: number | null, depth: number) {
    const whole = joined(outlineUnits(branch))
    const reading = {parent, depth, branch: branch.name}

    if (estimateTokens(whole) <= budget) {
      chain(parts, [whole], reading)

      return
    }

    const last = chain(parts, chunked(branch.units, budget), reading)

    for (const below of branch.branches) read(below, last, depth + 1)
  }

  read(root, null, 0)

  return {parts, tokens: tokensOf(parts), forksSession: false}
}
