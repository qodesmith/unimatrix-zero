import type {ThemesStore} from './themes-store'
import type {ThemeList} from '@uz/contract/theme'

import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

export const ThemesStoreContext = createContext<ThemesStore | null>(null)

export function useThemes(): ThemeList {
  const store = use(ThemesStoreContext)

  if (!store) throw new Error('useThemes needs <ThemesProvider> above it')

  return useSelector(store, state => state)
}
