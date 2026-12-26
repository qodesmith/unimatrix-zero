import type {Tree} from '@uz/contract/trees'

import {Store, useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

export type TreesStore = Store<Tree[]>

export function createTreesStore(trees: Tree[] = []): TreesStore {
  return new Store<Tree[]>(trees)
}

export const TreesContext = createContext<TreesStore>(createTreesStore())

function treeIn(trees: readonly Tree[], treeId: string) {
  return trees.find(tree => tree.id === treeId) ?? null
}

export function useTree(treeId: string) {
  return useSelector(use(TreesContext), trees => treeIn(trees, treeId))
}

/** Null while the Tree follows the global mode. */
export function useTreeOwnMode(treeId: string) {
  return useSelector(
    use(TreesContext),
    trees => treeIn(trees, treeId)?.permissionMode ?? null
  )
}
