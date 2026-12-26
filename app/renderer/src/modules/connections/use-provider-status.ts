import type {ProviderId, ProviderStatus} from '@uz/contract/providers'

import {useConnectionsState} from './use-connections'

export function useProviderStatus(
  provider: ProviderId
): ProviderStatus['status'] | null {
  return useConnectionsState(state =>
    state.loaded
      ? (state.statuses.find(status => status.provider === provider)?.status ??
        null)
      : null
  )
}
