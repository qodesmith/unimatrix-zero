import type {ConnectionsStore} from './connections-store'
import type {Command} from '@uz/contract/commands'
import type {ProviderId} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use} from 'react'
import {toast} from 'sonner'

import {withFailure, withRefresh} from './cards'
import {useSignInAgainStore} from './sign-in-again'

export const ConnectionsStoreContext = createContext<ConnectionsStore | null>(
  null
)

export function useConnectionsStore() {
  const store = use(ConnectionsStoreContext)

  if (!store) {
    throw new Error('useConnections needs <ConnectionsProvider> above it')
  }

  return store
}

export function useConnections() {
  const store = useConnectionsStore()
  const signInAgainStore = useSignInAgainStore()
  const state = useSelector(store, current => current)

  async function run(provider: ProviderId, command: Command) {
    const outcome = await bridge().send(command)

    if (!outcome.ok) {
      store.setState(current =>
        withFailure(current, provider, {
          reason: 'failed',
          message: outcome.error.message,
        })
      )
    }
  }

  return {
    state,
    connect: async (provider: ProviderId) =>
      run(provider, {type: 'provider.connect', provider}),
    openSignInAgain: async (provider: ProviderId) => {
      signInAgainStore.setState(() => provider)
      await run(provider, {type: 'provider.connect', provider})
    },
    closeSignInAgain: () => signInAgainStore.setState(() => null),
    openPage: async (provider: ProviderId) =>
      run(provider, {type: 'sign-in.open-page', provider}),
    submitCode: async (provider: ProviderId, code: string) =>
      run(provider, {type: 'sign-in.code', provider, code}),
    cancel: async (provider: ProviderId) =>
      run(provider, {type: 'sign-in.cancel', provider}),
    /** Asked from a Band, far from the card, so a refusal shows as a toast. */
    downloadAgain: async (provider: ProviderId) => {
      const outcome = await bridge().send({
        type: 'provider.download-again',
        provider,
      })

      if (!outcome.ok) toast(outcome.error.message)
    },
    refreshUsage: async (provider: ProviderId) => {
      store.setState(current => withRefresh(current, provider, 'refreshing'))
      const outcome = await bridge().send({type: 'usage.refresh', provider})
      store.setState(current =>
        withRefresh(current, provider, outcome.ok ? null : 'failed')
      )
    },
  }
}

export type ConnectionsControls = ReturnType<typeof useConnections>
