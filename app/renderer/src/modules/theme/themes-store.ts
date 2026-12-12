import type {AppEvent} from '@uz/contract/events'
import type {Theme, ThemeEntry, ThemeId, ThemeList} from '@uz/contract/theme'

import {Store} from '@tanstack/react-store'
import {HEARTH_ENTRY} from '@uz/contract/theme'

/** Null until main's snapshot arrives. */
export type ThemesStore = Store<ThemeList | null>

export function createThemesStore(): ThemesStore {
  return new Store<ThemeList | null>(null)
}

export function applyThemesEvent(store: ThemesStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'THEMES_CHANGED') {
    store.setState(() => event.themes)
  }
}

export function shownEntry(themes: ThemeList, id: ThemeId): ThemeEntry {
  return themes.find(entry => entry.id === id) ?? HEARTH_ENTRY
}

export function themeFor(themes: ThemeList, id: ThemeId): Theme {
  return shownEntry(themes, id).theme
}
