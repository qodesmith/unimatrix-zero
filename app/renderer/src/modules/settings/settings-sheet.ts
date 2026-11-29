import type {Section} from './ui/settings-sections'

import {Store, useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

interface SettingsSheet {
  open: boolean
  section: Section
}

export type SettingsSheetStore = Store<SettingsSheet>

export function createSettingsSheetStore(): SettingsSheetStore {
  return new Store<SettingsSheet>({open: false, section: 'Appearance'})
}

export const SettingsSheetContext = createContext<SettingsSheetStore | null>(
  null
)

/** Settings opens from the sidebar, and at one section from elsewhere. */
export function useSettingsSheet() {
  const store = use(SettingsSheetContext)

  if (!store) {
    throw new Error('useSettingsSheet needs <SettingsProvider> above it')
  }

  const sheet = useSelector(store, state => state)

  return {
    ...sheet,
    setOpen: (open: boolean) => {
      store.setState(current => ({...current, open}))
    },
    choose: (section: Section) => {
      store.setState(current => ({...current, section}))
    },
    show: (section: Section) => {
      store.setState(() => ({open: true, section}))
    },
  }
}
