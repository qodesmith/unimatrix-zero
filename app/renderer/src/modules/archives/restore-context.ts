import {createContext} from 'react'

/** Null outside the app, where nothing can show a restore. */
export const RestoreContext = createContext<{
  pick: () => Promise<void>
} | null>(null)
