import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applyThemesEvent, createThemesStore} from '../themes-store'
import {ThemesStoreContext} from '../use-themes'

export function ThemesProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createThemesStore)

  useEffect(
    () => bridge().subscribe(event => applyThemesEvent(store, event)),
    [store]
  )

  return <ThemesStoreContext value={store}>{children}</ThemesStoreContext>
}
