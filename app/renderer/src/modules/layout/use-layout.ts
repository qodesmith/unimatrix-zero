import type {LayoutStore} from './layout-store'
import type {Layout, LayoutUpdate} from '@uz/contract/layout'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

import {updateLayout} from './layout-store'

export const LayoutStoreContext = createContext<LayoutStore | null>(null)

function useLayoutStore() {
  const store = use(LayoutStoreContext)

  if (!store) throw new Error('useLayout needs <LayoutProvider> above it')

  return store
}

export function useLayout(): Layout {
  return useSelector(useLayoutStore(), state => state)
}

export function useUpdateLayout() {
  const store = useLayoutStore()

  return async (changes: LayoutUpdate) =>
    updateLayout(store, changes, async saved =>
      bridge().send({type: 'layout.update', changes: saved})
    )
}
