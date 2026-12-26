import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {createSettingsSheetStore, SettingsSheetContext} from '../settings-sheet'
import {applySettingsEvent, createSettingsStore} from '../settings-store'
import {SettingsStoreContext} from '../use-settings'

export function SettingsProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createSettingsStore)
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [sheet] = useState(createSettingsSheetStore)

  useEffect(
    () => bridge().subscribe(event => applySettingsEvent(store, event)),
    [store]
  )

  return (
    <SettingsStoreContext value={store}>
      <SettingsSheetContext value={sheet}>{children}</SettingsSheetContext>
    </SettingsStoreContext>
  )
}
