import type {UsageRefreshEvent, UsageRefreshState} from './machine'

import {expect, it} from 'vitest'

import {initialUsageRefresh, usageRefreshTransition} from './machine'

const refreshing = {status: 'refreshing'} satisfies UsageRefreshState

const failed = {status: 'failed'} satisfies UsageRefreshState

const EVENTS = {
  refreshAsked: {type: 'refreshAsked'},
  refreshed: {type: 'refreshed'},
  refreshFailed: {type: 'refreshFailed'},
  usageUpdated: {type: 'usageUpdated'},
} satisfies Record<UsageRefreshEvent['type'], UsageRefreshEvent>

function movedBy(state: UsageRefreshState) {
  return Object.entries(EVENTS).flatMap(([type, event]) =>
    usageRefreshTransition(state, event) === state ? [] : [type]
  )
}

it('starts a Refresh from rest or after a failed one, never while one runs', () => {
  expect(
    usageRefreshTransition(initialUsageRefresh, EVENTS.refreshAsked)
  ).toEqual(refreshing)
  expect(usageRefreshTransition(failed, EVENTS.refreshAsked)).toEqual(
    refreshing
  )
  expect(movedBy(refreshing)).not.toContain('refreshAsked')
})

it('settles a running Refresh by how it ended', () => {
  expect(usageRefreshTransition(refreshing, EVENTS.refreshed)).toEqual(
    initialUsageRefresh
  )
  expect(usageRefreshTransition(refreshing, EVENTS.refreshFailed)).toEqual(
    failed
  )
})

it('forgets a failed Refresh once a new figure comes, but not one still running', () => {
  expect(usageRefreshTransition(failed, EVENTS.usageUpdated)).toEqual(
    initialUsageRefresh
  )
  expect(movedBy(refreshing)).not.toContain('usageUpdated')
})

it('moves on no other event', () => {
  expect(movedBy(initialUsageRefresh)).toEqual(['refreshAsked'])
  expect(movedBy(refreshing)).toEqual(['refreshed', 'refreshFailed'])
  expect(movedBy(failed)).toEqual(['refreshAsked', 'usageUpdated'])
})
