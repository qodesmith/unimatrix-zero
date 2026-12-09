import type {SearchSort} from '@uz/contract/search'

/**
 * Starting weights, to tune on real data (#44): a title match outranks any
 * count of matching Turns, each further Turn counts for less, and recent
 * activity nudges between Trees that match alike.
 */
const TITLE_WEIGHT = 100

const RECENCY_WEIGHT = 0.5

const RECENCY_HALF_LIFE_DAYS = 14

const DAY_MS = 24 * 60 * 60 * 1000

export interface Ranked {
  treeId: string
  titleMatch: boolean
  matchCount: number
  lastActiveAt: Date
  createdAt: Date
}

function score(tree: Ranked, now: Date) {
  const days = Math.max(0, now.getTime() - tree.lastActiveAt.getTime()) / DAY_MS

  return (
    (tree.titleMatch ? TITLE_WEIGHT : 0) +
    Math.log2(1 + tree.matchCount) +
    RECENCY_WEIGHT * 0.5 ** (days / RECENCY_HALF_LIFE_DAYS)
  )
}

/** Newest first; ties keep a stable order by id. */
function newestFirst(time: (tree: Ranked) => Date) {
  return (a: Ranked, b: Ranked) =>
    time(b).getTime() - time(a).getTime() || b.treeId.localeCompare(a.treeId)
}

const byLastActive = newestFirst(tree => tree.lastActiveAt)

export function ranked<T extends Ranked>(
  trees: T[],
  sort: SearchSort,
  now: Date
): T[] {
  if (sort === 'created')
    return trees.toSorted(newestFirst(tree => tree.createdAt))

  if (sort === 'last-active') return trees.toSorted(byLastActive)

  const scores = new Map(trees.map(tree => [tree, score(tree, now)]))

  return trees.toSorted(
    (a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0) || byLastActive(a, b)
  )
}
