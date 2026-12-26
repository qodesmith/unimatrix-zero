import type {
  Model,
  ModelChoice,
  ProviderId,
  ProviderStatus,
  Usage,
} from '@uz/contract/providers'

import {limitOnModel} from '#modules/usage/main'
import {concreteOf, findModel, PROVIDER_NAMES} from '@uz/contract/providers'

export type WantedModel = ModelChoice & {entry: string | null}

export function wantedOf(
  picked: WantedModel | null,
  attachedTo: ModelChoice | null,
  lastModel: ModelChoice | null
): WantedModel | null {
  if (picked) return picked

  const recorded = attachedTo ?? lastModel

  return (
    recorded && {
      provider: recorded.provider,
      model: recorded.model,
      entry: null,
    }
  )
}

/**
 * All a pick reads of a status. `samePickStatuses`, below, compares each field,
 * so a field added here is added there too.
 */
export type PickStatus = Pick<ProviderStatus, 'provider' | 'status'> & {
  account: object | null
}

/** By what a pick reads, so a download's progress picks no Model again. */
export function samePickStatuses(
  a: readonly PickStatus[],
  b: readonly PickStatus[]
) {
  return (
    a.length === b.length &&
    a.every(
      ({provider, status, account}, at) =>
        b[at]?.provider === provider &&
        b[at].status === status &&
        (b[at].account === null) === (account === null)
    )
  )
}

export interface ModelPickInput {
  wanted: WantedModel | null
  statuses: PickStatus[]
  models: Record<ProviderId, Model[]>
}

interface ModelGroup {
  provider: ProviderId
  models: Model[]
}

export type SelectedModel = WantedModel & {name: string}

export interface ModelPick {
  groups: ModelGroup[]
  selected: SelectedModel | null
  notice: string | null
  signInAgain: ProviderId | null
  heldBecause: string | null
}

const LOADING = 'Loading Models…'

/** Resolved now, so a later move of the alias or default leaves it be. */
export function pickedFrom(provider: ProviderId, model: Model): WantedModel {
  return {provider, model: concreteOf(model), entry: model.id}
}

function isConnected(status: PickStatus) {
  return status.account !== null && status.status !== 'signed-out'
}

function defaultOf(models: Model[]) {
  const usable = models.filter(model => !model.needsAppUpdate)

  return usable.find(model => model.isDefault) ?? usable[0] ?? null
}

function selectedOf(provider: ProviderId, model: Model): SelectedModel {
  return {...pickedFrom(provider, model), name: model.name}
}

type Selection = Pick<ModelPick, 'selected' | 'heldBecause'>

function startOn(
  provider: ProviderId,
  models: Record<ProviderId, Model[]>
): Selection {
  const listed = models[provider]

  if (listed.length === 0) return {selected: null, heldBecause: LOADING}

  const fallback = defaultOf(listed)

  return fallback
    ? {selected: selectedOf(provider, fallback), heldBecause: null}
    : {
        selected: null,
        heldBecause: `${PROVIDER_NAMES[provider]} offers no Model this app version can use`,
      }
}

function startOnFirstConnected({statuses, models}: ModelPickInput): Selection {
  const first = statuses.find(isConnected)

  return first
    ? startOn(first.provider, models)
    : {selected: null, heldBecause: 'Connect a Provider to send'}
}

function entryOf(listed: Model[], wanted: WantedModel) {
  const picked = listed.find(
    model => model.id === wanted.entry && concreteOf(model) === wanted.model
  )

  return picked ?? findModel(listed, wanted.model)
}

function pickAnother(notice: string) {
  return {selected: null, notice, heldBecause: 'Pick a Model to send'}
}

function fromList(wanted: WantedModel, models: Record<ProviderId, Model[]>) {
  const listed = models[wanted.provider]

  if (listed.length === 0) {
    return {selected: null, notice: null, heldBecause: LOADING}
  }

  const found = entryOf(listed, wanted)

  if (!found) return pickAnother(`${wanted.model} is no longer offered`)

  if (found.needsAppUpdate)
    return pickAnother(`${found.name} needs an app update`)

  return {
    selected: selectedOf(wanted.provider, found),
    notice: null,
    heldBecause: null,
  }
}

function fromWanted(
  wanted: WantedModel,
  input: ModelPickInput
): Omit<ModelPick, 'groups' | 'signInAgain'> {
  const status = input.statuses.find(one => one.provider === wanted.provider)
  const name = PROVIDER_NAMES[wanted.provider]

  if (status?.status === 'signed-out') {
    const found = entryOf(input.models[wanted.provider], wanted)

    return {
      selected: {
        ...wanted,
        name: found?.name ?? wanted.model,
        entry: found?.id ?? null,
      },
      notice: null,
      heldBecause: `Sign in to ${name} again to send`,
    }
  }

  if (status && isConnected(status)) return fromList(wanted, input.models)

  const started = startOnFirstConnected(input)
  const notice = `${name} isn’t connected`

  return {
    ...started,
    notice: started.selected
      ? `${notice} · using ${started.selected.name}`
      : notice,
  }
}

const HOST_NOT_READY: Partial<
  Record<ProviderStatus['status'], (name: string) => string>
> = {
  starting: name => `${name} is starting…`,
  restarting: name => `${name} is starting…`,
  failed: name => `${name} isn’t running`,
}

function heldUntilReady(pick: ModelPick, statuses: PickStatus[]): ModelPick {
  if (!pick.selected || pick.heldBecause !== null) return pick

  const {provider} = pick.selected
  const status = statuses.find(one => one.provider === provider)?.status
  const held = status && HOST_NOT_READY[status]

  return held ? {...pick, heldBecause: held(PROVIDER_NAMES[provider])} : pick
}

export function pickModel(input: ModelPickInput): ModelPick {
  return heldUntilReady(pickFrom(input), input.statuses)
}

function pickFrom(input: ModelPickInput): ModelPick {
  const {wanted, statuses, models} = input

  const groups = statuses
    .filter(status => status.account !== null)
    .map(({provider}) => ({provider, models: models[provider]}))
    .filter(group => group.models.length > 0)

  if (wanted === null) {
    return {
      groups,
      ...startOnFirstConnected(input),
      notice: null,
      signInAgain: null,
    }
  }

  const status = statuses.find(one => one.provider === wanted.provider)

  return {
    groups,
    ...fromWanted(wanted, input),
    signInAgain: status?.status === 'signed-out' ? wanted.provider : null,
  }
}

interface OfferInput {
  statuses: ProviderStatus[]
  models: Record<ProviderId, Model[]>
  usage: Record<ProviderId, Usage | null>
}

function namedEntry(listed: Model[], model: Model) {
  const named = findModel(listed, concreteOf(model))

  return named && !named.needsAppUpdate ? named : model
}

function defaultFirst(listed: Model[]) {
  const fallback = defaultOf(listed)
  const usable = listed.filter(model => !model.needsAppUpdate)

  return fallback ? [fallback, ...usable.filter(one => one !== fallback)] : []
}

export function offerFor(
  limited: ProviderId,
  {statuses, models, usage}: OfferInput,
  now: number
): SelectedModel | null {
  const other = statuses.find(status => status.provider !== limited)

  if (!other || !isConnected(other)) return null

  const {provider} = other
  const listed = models[provider]

  for (const candidate of defaultFirst(listed)) {
    const named = namedEntry(listed, candidate)

    if (!limitOnModel(usage[provider], named.name, now)) {
      return selectedOf(provider, named)
    }
  }

  return null
}
