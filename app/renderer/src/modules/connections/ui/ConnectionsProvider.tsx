import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {
  applyConnectionsEvent,
  createConnectionsStore,
} from '../connections-store'
import {createSignInAgainStore, SignInAgainContext} from '../sign-in-again'
import {ConnectionsStoreContext} from '../use-connections'
import {SignInAgainDialog} from './SignInAgainDialog'

/**
 * Each subscription makes main send a `SNAPSHOT`, which every listener takes as
 * a fresh start.
 */
export function ConnectionsProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createConnectionsStore)
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [signInAgain] = useState(createSignInAgainStore)

  useEffect(
    () => bridge().subscribe(event => applyConnectionsEvent(store, event)),
    [store]
  )

  return (
    <ConnectionsStoreContext value={store}>
      <SignInAgainContext value={signInAgain}>
        {children}
        <SignInAgainDialog />
      </SignInAgainContext>
    </ConnectionsStoreContext>
  )
}
