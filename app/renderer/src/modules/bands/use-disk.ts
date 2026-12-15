import type {DiskStore} from './disk-store'

import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

import {dismissLowDisk} from './disk-store'

export const DiskStoreContext = createContext<DiskStore | null>(null)

export function useDisk() {
  const store = use(DiskStoreContext)

  if (!store) throw new Error('useDisk needs <BandsProvider> above it')

  return {
    state: useSelector(store, current => current),
    dismissLow: () => dismissLowDisk(store),
  }
}
