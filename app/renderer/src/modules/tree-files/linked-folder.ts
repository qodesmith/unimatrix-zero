import type {Tree} from '@uz/contract/trees'

import {createContext, use} from 'react'

export const LinkedFolderContext = createContext<Tree['linkedFolder']>(null)

export function useLinkedFolder() {
  return use(LinkedFolderContext)
}
