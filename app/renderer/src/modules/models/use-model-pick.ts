import type {ModelPick, WantedModel} from './pick-model'
import type {ProviderId} from '@uz/contract/providers'
import type {Reply} from '@uz/contract/turns'

import {useConnectionsState} from '#modules/connections/main'
import {useNow} from '#modules/now/main'
import {modelName} from '@uz/contract/providers'

import {offerFor, pickModel, samePickStatuses, wantedOf} from './pick-model'

const NOT_LOADED: ModelPick = {
  groups: [],
  selected: null,
  notice: null,
  signInAgain: null,
  heldBecause: '',
}

export function useModelPick(
  picked: WantedModel | null,
  attachedTo: Reply | null
): ModelPick {
  const loaded = useConnectionsState(state => state.loaded)
  const lastModel = useConnectionsState(state => state.lastModel)

  const statuses = useConnectionsState(
    state => state.statuses,
    samePickStatuses
  )

  const models = useConnectionsState(state => state.models)

  if (!loaded) return NOT_LOADED

  return pickModel({
    wanted: wantedOf(picked, attachedTo, lastModel),
    statuses,
    models,
  })
}

export function useModelName(provider: ProviderId, id: string) {
  return useConnectionsState(state => modelName(state.models[provider], id))
}

export function useOffer(limited: ProviderId | null) {
  const now = useNow()

  return useConnectionsState(state =>
    limited === null || !state.loaded ? null : offerFor(limited, state, now)
  )
}
