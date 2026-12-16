import type {ModelChoice} from '@uz/contract/providers'

import {useConnections} from '#modules/connections/main'
import {useNow} from '#modules/now/main'
import {PROVIDER_NAMES, findModel} from '@uz/contract/providers'

import {limitNotice, limitOnModel} from './usage'

/** Every Provider set up in the app, signed in or not. */
export function useUsageProviders() {
  const {state} = useConnections()

  return state.statuses
    .filter(({status}) => status !== 'not-connected')
    .map(({provider}) => ({provider, usage: state.usage[provider]}))
}

/**
 * What the Input says in place of its text box while a reached limit holds its
 * Model.
 */
export function useLimitNotice(picked: (ModelChoice & {name: string}) | null) {
  const {state} = useConnections()
  const now = useNow()

  if (!picked) return null

  const {provider} = picked

  const name =
    findModel(state.models[provider], picked.model)?.name ?? picked.name

  const limit = limitOnModel(state.usage[provider], name, now)

  return limit && limitNotice(PROVIDER_NAMES[provider], limit, now)
}
