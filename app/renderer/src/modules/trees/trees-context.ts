import type {Tree} from '@uz/contract/trees'

import {createContext, use} from 'react'

export const TreesContext = createContext<readonly Tree[]>([])

/** Null outside <TreesContext>, and for a Tree deleted meanwhile. */
export function useTree(treeId: string) {
  return use(TreesContext).find(tree => tree.id === treeId) ?? null
}
