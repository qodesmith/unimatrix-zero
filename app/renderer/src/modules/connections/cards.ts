import type {
  UsageRefreshEvent,
  UsageRefreshState,
} from './usage-refresh/machine'
import type {AppEvent} from '@uz/contract/events'
import type {
  Account,
  Model,
  ModelChoice,
  ProviderId,
  ProviderStatus,
  SignInFailure,
  SignInStep,
  Usage,
} from '@uz/contract/providers'

import {ProviderIdSchema} from '@uz/contract/providers'

import {
  initialUsageRefresh,
  usageRefreshTransition,
} from './usage-refresh/machine'

export type Card =
  | {kind: 'idle'}
  | {kind: 'connecting'; step: SignInStep; pasting: boolean}
  | {kind: 'failed'; failure: SignInFailure}
  | {kind: 'connected'; account: Account}
  | {
      kind: 'signed-out'
      account: Account
      by: NonNullable<ProviderStatus['signedOutBy']>
    }

export interface ConnectionsState {
  loaded: boolean
  statuses: ProviderStatus[]
  signIn: SignInStep | null
  pasting: boolean
  failures: Partial<Record<ProviderId, SignInFailure>>
  models: Record<ProviderId, Model[]>
  lastModel: ModelChoice | null
  usage: Record<ProviderId, Usage | null>
  refreshes: Partial<Record<ProviderId, UsageRefreshState>>
}

export const NOT_LOADED: ConnectionsState = {
  loaded: false,
  statuses: ProviderIdSchema.options.map(provider => ({
    provider,
    status: 'not-connected',
    account: null,
    capabilities: null,
    sandbox: null,
    signedOutBy: null,
    program: null,
  })),
  signIn: null,
  pasting: false,
  failures: {},
  models: {claude: [], chatgpt: []},
  lastModel: null,
  usage: {claude: null, chatgpt: null},
  refreshes: {},
}

function without<T>(
  record: Partial<Record<ProviderId, T>>,
  provider: ProviderId
) {
  return Object.fromEntries(
    Object.entries(record).filter(([id]) => id !== provider)
  )
}

/** The same state back when the event moves nothing. */
export function withUsageRefresh(
  state: ConnectionsState,
  provider: ProviderId,
  event: UsageRefreshEvent
): ConnectionsState {
  const before = state.refreshes[provider] ?? initialUsageRefresh
  const after = usageRefreshTransition(before, event)

  if (after === before) return state

  return {
    ...state,
    refreshes:
      after.status === 'idle'
        ? without(state.refreshes, provider)
        : {...state.refreshes, [provider]: after},
  }
}

function withoutFailure(state: ConnectionsState, provider: ProviderId) {
  return without(state.failures, provider)
}

export function withFailure(
  state: ConnectionsState,
  provider: ProviderId,
  failure: SignInFailure
): ConnectionsState {
  return {...state, failures: {...state.failures, [provider]: failure}}
}

/** A `SNAPSHOT` replaces everything, dropping failures it can't know about. */
export function applyConnectionEvent(
  state: ConnectionsState,
  event: AppEvent
): ConnectionsState {
  if (event.type === 'SNAPSHOT') {
    return {
      loaded: true,
      statuses: event.providers,
      signIn: event.signIn,
      pasting: event.signIn?.step === 'paste-code',
      failures: {},
      models: event.models,
      lastModel: event.lastModel,
      usage: event.usage,
      refreshes: state.refreshes,
    }
  }

  if (event.type === 'USAGE_UPDATED') {
    const updated = {
      ...state,
      usage: {...state.usage, [event.provider]: event.usage},
    }

    return withUsageRefresh(updated, event.provider, {type: 'usageUpdated'})
  }

  if (event.type === 'MODELS_CHANGED') {
    return {
      ...state,
      models: {...state.models, [event.provider]: event.models},
    }
  }

  if (event.type === 'LAST_MODEL_CHANGED') {
    return {...state, lastModel: event.model}
  }

  if (event.type === 'PROVIDER_STATUS') {
    const {type: _type, ...status} = event

    return {
      ...state,
      statuses: state.statuses.map(current =>
        current.provider === status.provider ? status : current
      ),
    }
  }

  if (event.type === 'SIGN_IN_STEP') {
    return {
      ...state,
      signIn: event,
      pasting:
        event.step === 'paste-code' ||
        (state.pasting && state.signIn?.provider === event.provider),
      failures: withoutFailure(state, event.provider),
    }
  }

  if (event.type === 'SIGN_IN_FINISHED') {
    // A command refused while connecting says nothing once the connect is over.
    const finished = {
      ...state,
      signIn: null,
      pasting: false,
      failures: withoutFailure(state, event.provider),
    }

    return event.outcome === 'failed'
      ? withFailure(finished, event.provider, event.failure)
      : finished
  }

  return state
}

export function cardOf(state: ConnectionsState, provider: ProviderId): Card {
  const status = state.statuses.find(one => one.provider === provider)
  const account = status?.account ?? null
  const signedOut = status?.status === 'signed-out'

  if (account && !signedOut) return {kind: 'connected', account}

  if (state.signIn?.provider === provider) {
    return {kind: 'connecting', step: state.signIn, pasting: state.pasting}
  }

  const failure = state.failures[provider]

  if (failure) return {kind: 'failed', failure}

  return account
    ? {kind: 'signed-out', account, by: status?.signedOutBy ?? 'expiry'}
    : {kind: 'idle'}
}

/** Not while signing in, which Cancel ends. */
export function canRemove(state: ConnectionsState, provider: ProviderId) {
  const status = state.statuses.find(one => one.provider === provider)

  return (
    status !== undefined &&
    status.status !== 'not-connected' &&
    state.signIn?.provider !== provider
  )
}

export function switchedAccount(
  signedOutEmail: string | null,
  account: Account
) {
  return signedOutEmail !== null && account.email !== signedOutEmail
}

export function waitingFor(
  state: ConnectionsState,
  provider: ProviderId
): ProviderId | null {
  const connecting = state.signIn?.provider ?? null

  return connecting === provider ? null : connecting
}

export function anyConnected(state: ConnectionsState) {
  return state.statuses.some(status => status.account !== null)
}
