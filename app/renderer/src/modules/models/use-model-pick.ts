import type {ModelPick, WantedModel} from './pick-model'
import type {ProviderId} from '@uz/contract/providers'
import type {Reply} from '@uz/contract/turns'

import {useConnections} from '#modules/connections/main'
import {modelName} from '@uz/contract/providers'

import {pickModel, wantedOf} from './pick-model'

const NOT_LOADED: ModelPick = {
  groups: [],
  selected: null,
  notice: null,
  signInAgain: null,
  heldBecause: '',
}

/** Send is held with an empty reason until main's `SNAPSHOT` arrives. */
export function useModelPick(
  picked: WantedModel | null,
  attachedTo: Reply | null
): ModelPick {
  const {state} = useConnections()

  if (!state.loaded) return NOT_LOADED

  return pickModel({
    wanted: wantedOf(picked, attachedTo, state.lastModel),
    statuses: state.statuses,
    models: state.models,
  })
}

export function useModelName(provider: ProviderId, id: string) {
  const {state} = useConnections()

  return modelName(state.models[provider], id)
}
