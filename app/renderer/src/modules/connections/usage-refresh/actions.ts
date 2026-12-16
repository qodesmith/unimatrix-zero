import type {UsageRefreshEvent} from './machine'
import type {ProviderId} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'

interface UsageRefreshInput {
  provider: ProviderId
  send: (event: UsageRefreshEvent) => void
}

export async function askToRefresh({provider, send}: UsageRefreshInput) {
  const outcome = await bridge().send({type: 'usage.refresh', provider})

  send({type: outcome.ok ? 'refreshed' : 'refreshFailed'})
}
