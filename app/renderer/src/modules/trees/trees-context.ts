import type {Tree} from '@uz/contract/trees'

import {createContext, use} from 'react'

export const TreesContext = createContext<readonly Tree[]>([])

export function useTree(treeId: string) {
  return use(TreesContext).find(tree => tree.id === treeId) ?? null
}
