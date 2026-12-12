import type {ThemesStore} from './themes-store'
import type {ThemeList} from '@uz/contract/theme'

import {useSelector} from '@tanstack/react-store'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {createContext, use} from 'react'

export const ThemesStoreContext = createContext<ThemesStore | null>(null)

function useThemesStore() {
  const store = use(ThemesStoreContext)

  if (!store) throw new Error('useThemes needs <ThemesProvider> above it')

  return store
}

export function useThemes(): ThemeList {
  return useSelector(useThemesStore(), state => state ?? BUILT_IN_THEMES)
}

/** Null until main's snapshot arrives. */
export function useLoadedThemes(): ThemeList | null {
  return useSelector(useThemesStore(), state => state)
}
