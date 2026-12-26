import type {ConnectionsState} from './cards'
import type {ConnectionsStore} from './connections-store'
import type {Command} from '@uz/contract/commands'
import type {ProviderId} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'
import {shallow, useSelector} from '@tanstack/react-store'
import {createContext, use, useMemo} from 'react'
import {toast} from 'sonner'

import {canRemove, cardOf, waitingFor, withFailure} from './cards'
import {useSignInAgainStore} from './sign-in-again'

export const ConnectionsStoreContext = createContext<ConnectionsStore | null>(
  null
)

export function useConnectionsStore() {
  const store = use(ConnectionsStoreContext)

  if (!store) {
    throw new Error('Connections need <ConnectionsProvider> above them')
  }

  return store
}

/** Renders again only when `same` says that what `select` returns has changed. */
export function useConnectionsState<T>(
  select: (state: ConnectionsState) => T,
  same: (a: T, b: T) => boolean = shallow
): T {
  return useSelector(useConnectionsStore(), select, {compare: same})
}

export function useCard(provider: ProviderId) {
  return useConnectionsState(state => cardOf(state, provider))
}

function useWaitingFor(provider: ProviderId) {
  return useConnectionsState(state => waitingFor(state, provider))
}

export function useCanRemove(provider: ProviderId) {
  return useConnectionsState(state => canRemove(state, provider))
}

/** Reads no state, so a caller never renders again for a change in it. */
export function useConnectionActions() {
  const store = useConnectionsStore()
  const signInAgainStore = useSignInAgainStore()

  return useMemo(() => {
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
      downloadAgain: async (provider: ProviderId) => {
        const outcome = await bridge().send({
          type: 'provider.download-again',
          provider,
        })

        if (!outcome.ok) toast(outcome.error.message)
      },
    }
  }, [store, signInAgainStore])
}

/** What `<ProviderCard>` and `<Connect>` take for one Provider. */
export function useConnection(provider: ProviderId) {
  const connections = useConnectionActions()

  return {
    provider,
    card: useCard(provider),
    waitingFor: useWaitingFor(provider),
    connect: () => void connections.connect(provider),
    cancel: () => void connections.cancel(provider),
    openPage: () => void connections.openPage(provider),
    submitCode: (code: string) => void connections.submitCode(provider, code),
  }
}
