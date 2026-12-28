import type {UpdatesStore} from './updates-store'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'

export const UpdatesStoreContext = createContext<UpdatesStore | null>(null)

function useUpdatesStore() {
  const store = use(UpdatesStoreContext)

  if (!store) throw new Error('useUpdate needs <UpdatesProvider> above it')

  return store
}

export function useUpdate() {
  return {
    state: useSelector(useUpdatesStore(), ({update}) => update),
    download: () => {
      void bridge().send({type: 'updates.download'})
    },
    restart: () => {
      void bridge().send({type: 'updates.restart'})
    },
    dismissFailure: () => {
      void bridge().send({type: 'updates.dismiss-failure'})
    },
  }
}

export function useAppInfo() {
  return useSelector(useUpdatesStore(), ({app}) => app)
}

export function useWhatsNew() {
  const store = useUpdatesStore()

  return {
    whatsNew: useSelector(store, state => state.whatsNew),
    close: () => {
      store.setState(state => ({...state, whatsNew: null}))
      void bridge().send({type: 'updates.close-whats-new'})
    },
  }
}
