import type {ModelChoice} from '@uz/contract/providers'

import {useConnectionsState} from '#modules/connections/main'
import {useNow} from '#modules/now/main'
import {findModel} from '@uz/contract/providers'

import {limitNotice, limitOnModel} from './usage'

export function useUsageProviders() {
  const statuses = useConnectionsState(state => state.statuses)
  const usage = useConnectionsState(state => state.usage)

  return statuses
    .filter(({status}) => status !== 'not-connected')
    .map(({provider}) => ({provider, usage: usage[provider]}))
}

export function useLimitNotice(picked: (ModelChoice & {name: string}) | null) {
  const now = useNow()

  return useConnectionsState(({models, usage}) => {
    if (!picked) return null

    const {provider} = picked
    const name = findModel(models[provider], picked.model)?.name ?? picked.name
    const limit = limitOnModel(usage[provider], name, now)

    return limit && limitNotice(provider, limit, now)
  })
}
