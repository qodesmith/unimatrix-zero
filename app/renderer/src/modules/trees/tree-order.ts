import type {TreeSort} from '@uz/contract/layout'
import type {Collection, Tree} from '@uz/contract/trees'

import {treeName} from './tree-name'

interface CollectionGroup {
  collection: Collection
  trees: Tree[]
}

interface ArrangedTrees {
  groups: CollectionGroup[]
  /** At the top level. */
  loose: Tree[]
}

const byName = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
})

const COMPARE: Record<TreeSort, (a: Tree, b: Tree) => number> = {
  'last-active': (a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt),
  created: (a, b) => b.createdAt.localeCompare(a.createdAt),
  name: (a, b) => byName.compare(treeName(a), treeName(b)),
}

/** Collections by name, each with its Trees; the rest at the top level. */
export function arrangeTrees(
  trees: readonly Tree[],
  collections: readonly Collection[],
  sort: TreeSort
): ArrangedTrees {
  const sorted = trees.toSorted(
    (a, b) => COMPARE[sort](a, b) || b.id.localeCompare(a.id)
  )

  const groups = collections
    .toSorted(
      (a, b) => byName.compare(a.name, b.name) || a.id.localeCompare(b.id)
    )
    .map(collection => ({
      collection,
      trees: sorted.filter(tree => tree.collectionId === collection.id),
    }))

  const grouped = new Set(groups.map(group => group.collection.id))

  return {
    groups,
    loose: sorted.filter(
      tree => tree.collectionId === null || !grouped.has(tree.collectionId)
    ),
  }
}

export function nextCollectionName(collections: readonly Collection[]) {
  const taken = new Set(collections.map(collection => collection.name))
  let name = 'New Collection'

  for (let number = 2; taken.has(name); number++) {
    name = `New Collection ${number}`
  }

  return name
}
