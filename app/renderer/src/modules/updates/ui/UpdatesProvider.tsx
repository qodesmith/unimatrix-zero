import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applyUpdatesEvent, createUpdatesStore} from '../updates-store'
import {UpdatesStoreContext} from '../use-updates'

export function UpdatesProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createUpdatesStore)

  useEffect(
    () => bridge().subscribe(event => applyUpdatesEvent(store, event)),
    [store]
  )

  return <UpdatesStoreContext value={store}>{children}</UpdatesStoreContext>
}
