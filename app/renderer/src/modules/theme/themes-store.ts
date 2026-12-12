import type {AppEvent} from '@uz/contract/events'
import type {Theme, ThemeList} from '@uz/contract/theme'

import {Store} from '@tanstack/react-store'
import {hearth} from '@uz/contract/theme'

export const BUILT_IN_THEMES: ThemeList = [
  {id: 'hearth', builtIn: true, theme: hearth},
]

export type ThemesStore = Store<ThemeList>

export function createThemesStore(): ThemesStore {
  return new Store<ThemeList>(BUILT_IN_THEMES)
}

export function applyThemesEvent(store: ThemesStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'THEMES_CHANGED') {
    store.setState(() => event.themes)
  }
}

/** A Theme the list no longer has shows as Hearth. */
export function themeFor(themes: ThemeList, id: string): Theme {
  return themes.find(entry => entry.id === id)?.theme ?? hearth
}
