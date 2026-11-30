import type {Tree} from '@uz/contract/trees'

import {createContext, use} from 'react'

/** The open Tree's; null outside one, or when it works in no folder. */
export const LinkedFolderContext = createContext<Tree['linkedFolder']>(null)

export function useLinkedFolder() {
  return use(LinkedFolderContext)
}
