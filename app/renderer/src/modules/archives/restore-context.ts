import {createContext} from 'react'

export const RestoreContext = createContext<{
  pick: () => Promise<void>
} | null>(null)
