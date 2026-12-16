import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

export type UsageRefreshState =
  | {status: 'idle'}
  | {status: 'refreshing'}
  | {status: 'failed'; error: string}

export type UsageRefreshEvent =
  | {type: 'refreshAsked'}
  | {type: 'refreshed'}
  | {type: 'refreshFailed'; error: string}
  | {type: 'usageUpdated'}

export const initialUsageRefresh: UsageRefreshState = {status: 'idle'}

const transitions = {
  idle: {
    refreshAsked: () => ({status: 'refreshing'}),
  },
  refreshing: {
    refreshed: () => initialUsageRefresh,
    refreshFailed: (_, {error}) => ({status: 'failed', error}),
  },
  failed: {
    refreshAsked: () => ({status: 'refreshing'}),
    usageUpdated: () => initialUsageRefresh,
  },
} satisfies Transitions<UsageRefreshState, UsageRefreshEvent>

export const usageRefreshTransition = machine<
  UsageRefreshState,
  UsageRefreshEvent
>(transitions)
