import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

export type UsageRefreshState =
  | {status: 'idle'}
  | {status: 'refreshing'}
  | {status: 'failed'}

export type UsageRefreshEvent =
  | {type: 'refreshAsked'}
  | {type: 'refreshed'}
  | {type: 'refreshFailed'}
  | {type: 'usageUpdated'}

export const initialUsageRefresh: UsageRefreshState = {status: 'idle'}

const transitions = {
  idle: {
    refreshAsked: () => ({status: 'refreshing'}),
  },
  refreshing: {
    refreshed: () => initialUsageRefresh,
    refreshFailed: () => ({status: 'failed'}),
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
