import type {SettingsStore} from './settings-store'
import type {Settings, SettingsUpdate} from '@uz/contract/settings'

import {bridge} from '#modules/bridge/main'
import {shallow, useSelector} from '@tanstack/react-store'
import {createContext, use, useCallback} from 'react'

export const SettingsStoreContext = createContext<SettingsStore | null>(null)

function useSettingsStore() {
  const store = use(SettingsStoreContext)

  if (!store) throw new Error('useSettings needs <SettingsProvider> above it')

  return store
}

/** Renders again only when a field of what `select` returns has changed. */
export function useSettings<T>(select: (settings: Settings) => T): T {
  return useSelector(useSettingsStore().store, select, {compare: shallow})
}

export function useUpdateSettings() {
  const settings = useSettingsStore()

  return useCallback(
    async (changes: SettingsUpdate) =>
      settings.update(changes, async () =>
        bridge().send({type: 'settings.update', changes})
      ),
    [settings]
  )
}
