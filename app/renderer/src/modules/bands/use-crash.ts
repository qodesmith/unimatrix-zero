import type {CrashStore} from './crash-store'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

export const CrashStoreContext = createContext<CrashStore | null>(null)

export function useCrash() {
  const store = use(CrashStoreContext)

  if (!store) throw new Error('useCrash needs <BandsProvider> above it')

  return {
    crash: useSelector(store, current => current),
    /** Main forgets the Band too, never the entry in Diagnostics. */
    dismiss: () => {
      store.setState(() => null)
      void bridge().send({type: 'crash.dismiss'})
    },
  }
}
