import type {Tree} from '@uz/contract/trees'

import {RECENT_SEARCH_TREES} from '@uz/contract/layout'

/** Those last opened from search, then the rest by activity. */
export function recentTrees<T extends Pick<Tree, 'id' | 'lastActiveAt'>>(
  trees: T[],
  fromSearch: string[]
): T[] {
  const byId = new Map(trees.map(tree => [tree.id, tree]))
  const searched = fromSearch.flatMap(id => byId.get(id) ?? [])
  const picked = new Set(searched)

  const rest = trees
    .filter(tree => !picked.has(tree))
    .toSorted((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))

  return [...searched, ...rest].slice(0, RECENT_SEARCH_TREES)
}

export function withRecent(ids: string[], treeId: string): string[] {
  return [treeId, ...ids.filter(id => id !== treeId)].slice(
    0,
    RECENT_SEARCH_TREES
  )
}
