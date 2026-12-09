import type {SearchSort} from '@uz/contract/search'

/**
 * Starting weights, to tune on real data (#44): a title match outranks any
 * count of matching Turns, each further Turn counts for less, and recent
 * activity nudges between Trees that match alike.
 */
const TITLE_WEIGHT = 100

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
    0.5 ** (days / RECENCY_HALF_LIFE_DAYS)
  )
}

export function ranked<T extends Ranked>(
  trees: T[],
  sort: SearchSort,
  now: Date
): T[] {
  const byTime = (pick: (tree: T) => Date) => (a: T, b: T) =>
    pick(b).getTime() - pick(a).getTime() || b.treeId.localeCompare(a.treeId)

  switch (sort) {
    case 'best': {
      const scores = new Map(trees.map(tree => [tree, score(tree, now)]))

      return trees.toSorted(
        (a, b) =>
          (scores.get(b) ?? 0) - (scores.get(a) ?? 0) ||
          byTime(tree => tree.lastActiveAt)(a, b)
      )
    }

    case 'last-active':
      return trees.toSorted(byTime(tree => tree.lastActiveAt))

    case 'created':
      return trees.toSorted(byTime(tree => tree.createdAt))
  }
}
