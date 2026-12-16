import type {ConnectionsState} from './cards'
import type {AppEvent} from '@uz/contract/events'

import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {expect, it} from 'vitest'

import {
  NOT_LOADED,
  applyConnectionEvent,
  cardOf,
  switchedAccount,
  withFailure,
  withUsageRefresh,
} from './cards'

const url = 'https://claude.com/cai/oauth/authorize?code=true&state=s'

const account = {email: 'sam@example.com', plan: 'Max'}

function fold(events: AppEvent[]) {
  return events.reduce(applyConnectionEvent, NOT_LOADED)
}

const snapshot: AppEvent = {
  type: 'SNAPSHOT',
  app: {version: '1.0.0'},
  replies: [],
  approvals: [],
  adminAsks: [],
  providers: [
    {
      provider: 'claude',
      status: 'not-connected',
      account: null,
      capabilities: null,
      sandbox: null,
      signedOutBy: null,
      program: null,
    },
    {
      provider: 'chatgpt',
      status: 'not-connected',
      account: null,
      capabilities: null,
      sandbox: null,
      signedOutBy: null,
      program: null,
    },
  ],
  models: {claude: [], chatgpt: []},
  usage: {claude: null, chatgpt: null},
  lastModel: null,
  signIn: null,
  settings: DEFAULT_SETTINGS,
  systemPrompts: {entries: [...PRESETS]},
  mcpServers: {entries: []},
  mcpServerStatus: [],
  missingPrograms: [],
  skills: {folders: [], plugins: []},
  disk: {level: 'ok'},
  layout: DEFAULT_LAYOUT,
  themes: BUILT_IN_THEMES,
}

it('shows every card ready to connect once main has answered', () => {
  const state = fold([snapshot])

  expect(state.loaded).toBe(true)
  expect(cardOf(state, 'claude')).toEqual({kind: 'idle'})
})

it('follows the steps of connecting, then shows the account', () => {
  const step = {
    type: 'SIGN_IN_STEP',
    provider: 'claude',
    step: 'sign-in-page',
    url,
  } as const

  const connecting = fold([snapshot, step])

  expect(cardOf(connecting, 'claude')).toEqual({
    kind: 'connecting',
    step,
    pasting: false,
  })
  expect(cardOf(connecting, 'chatgpt')).toEqual({kind: 'idle'})

  const connected = fold([
    snapshot,
    step,
    {
      type: 'SIGN_IN_FINISHED',
      provider: 'claude',
      outcome: 'connected',
      account,
    },
    {
      type: 'PROVIDER_STATUS',
      provider: 'claude',
      status: 'ready',
      account,
      capabilities: CAPABILITIES.claude,
      sandbox: null,
      signedOutBy: null,
      program: null,
    },
  ])

  expect(cardOf(connected, 'claude')).toEqual({kind: 'connected', account})
})

it('keeps the paste step listed once a page with a code was opened', () => {
  const state = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'paste-code', url},
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'check-plan'},
  ])

  expect(cardOf(state, 'claude')).toMatchObject({
    kind: 'connecting',
    pasting: true,
  })
})

it('forgets the paste step when a connect finishes', () => {
  const state = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'paste-code', url},
    {type: 'SIGN_IN_FINISHED', provider: 'claude', outcome: 'canceled'},
  ])

  expect(state.pasting).toBe(false)
})

it('shows a failure until connecting starts again', () => {
  const failure = {reason: 'plan-refused', message: 'No plan.'} as const

  const failed = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'check-plan'},
    {
      type: 'SIGN_IN_FINISHED',
      provider: 'claude',
      outcome: 'failed',
      failure,
    },
  ])

  expect(cardOf(failed, 'claude')).toEqual({kind: 'failed', failure})
  expect(
    cardOf(
      applyConnectionEvent(failed, {
        type: 'SIGN_IN_STEP',
        provider: 'claude',
        step: 'get-ready',
      }),
      'claude'
    )
  ).toMatchObject({kind: 'connecting'})
})

it('goes back to Connect when connecting is canceled', () => {
  const state = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'get-ready'},
    {type: 'SIGN_IN_FINISHED', provider: 'claude', outcome: 'canceled'},
  ])

  expect(cardOf(state, 'claude')).toEqual({kind: 'idle'})
})

it('goes back to Connect when a connect is canceled after main refused a command during it', () => {
  const connecting = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'get-ready'},
  ])

  const refused = withFailure(connecting, 'claude', {
    reason: 'failed',
    message: 'You can connect Claude once Claude is done.',
  })

  const canceled = applyConnectionEvent(refused, {
    type: 'SIGN_IN_FINISHED',
    provider: 'claude',
    outcome: 'canceled',
  })

  expect(cardOf(canceled, 'claude')).toEqual({kind: 'idle'})
})

it('picks up a connect in progress from the SNAPSHOT', () => {
  const step = {
    type: 'SIGN_IN_STEP',
    provider: 'claude',
    step: 'paste-code',
    url,
  } as const

  const state = fold([{...snapshot, signIn: step}])

  expect(cardOf(state, 'claude')).toEqual({
    kind: 'connecting',
    step,
    pasting: true,
  })
})

const opus = {
  id: 'opus',
  name: 'Opus',
  isDefault: true,
  resolvesTo: null,
  needsAppUpdate: false,
}

it("keeps each Provider's Models from the SNAPSHOT, then from each refresh", () => {
  const sonnet = {...opus, id: 'sonnet', name: 'Sonnet', isDefault: false}
  const loaded = fold([{...snapshot, models: {claude: [opus], chatgpt: []}}])

  expect(loaded.models.claude).toEqual([opus])

  const refreshed = applyConnectionEvent(loaded, {
    type: 'MODELS_CHANGED',
    provider: 'claude',
    models: [opus, sonnet],
  })

  expect(refreshed.models).toEqual({claude: [opus, sonnet], chatgpt: []})
})

it('follows the last-used Model from the SNAPSHOT, then from each send', () => {
  const first = {provider: 'claude', model: 'opus'} as const
  const loaded = fold([{...snapshot, lastModel: first}])

  expect(loaded.lastModel).toEqual(first)

  const next = {provider: 'chatgpt', model: 'gpt-5'} as const

  expect(
    applyConnectionEvent(loaded, {type: 'LAST_MODEL_CHANGED', model: next})
      .lastModel
  ).toEqual(next)
})

const read = {
  windows: [
    {
      id: 'five-hour',
      minutes: 300,
      model: null,
      usedPercent: 40,
      resetsAt: null,
    },
  ],
  onCredits: false,
  readable: true,
  updatedAt: '2026-12-15T12:00:00.000Z',
}

it("keeps each Provider's usage from the SNAPSHOT, then from each update", () => {
  const loaded = fold([{...snapshot, usage: {claude: read, chatgpt: null}}])

  expect(loaded.usage).toEqual({claude: read, chatgpt: null})

  const later = {...read, updatedAt: '2026-12-15T12:05:00.000Z'}

  expect(
    applyConnectionEvent(loaded, {
      type: 'USAGE_UPDATED',
      provider: 'chatgpt',
      usage: later,
    }).usage
  ).toEqual({claude: read, chatgpt: later})
})

it('forgets a failed Refresh once a new figure comes, but not one still running', () => {
  const loaded = fold([{...snapshot, usage: {claude: read, chatgpt: read}}])

  const failed = withUsageRefresh(
    withUsageRefresh(
      withUsageRefresh(loaded, 'claude', {type: 'refreshAsked'}),
      'claude',
      {type: 'refreshFailed'}
    ),
    'chatgpt',
    {type: 'refreshAsked'}
  )

  const updated = (
    [
      {type: 'USAGE_UPDATED', provider: 'claude', usage: read},
      {type: 'USAGE_UPDATED', provider: 'chatgpt', usage: read},
    ] satisfies AppEvent[]
  ).reduce<ConnectionsState>(applyConnectionEvent, failed)

  expect(updated.refreshes).toEqual({chatgpt: {status: 'refreshing'}})
})

const signedOut: AppEvent = {
  type: 'PROVIDER_STATUS',
  provider: 'claude',
  status: 'signed-out',
  account,
  capabilities: CAPABILITIES.claude,
  sandbox: null,
  signedOutBy: 'expiry',
  program: null,
}

it('offers to sign a signed-out Provider in again, follows the steps, then shows the failure or the account', () => {
  const step = {
    type: 'SIGN_IN_STEP',
    provider: 'claude',
    step: 'sign-in-page',
    url,
  } as const

  const failure = {reason: 'plan-refused', message: 'No plan.'} as const

  expect(cardOf(fold([snapshot, signedOut]), 'claude')).toEqual({
    kind: 'signed-out',
    account,
    by: 'expiry',
  })
  expect(cardOf(fold([snapshot, signedOut, step]), 'claude')).toMatchObject({
    kind: 'connecting',
  })
  expect(
    cardOf(
      fold([
        snapshot,
        signedOut,
        step,
        {
          type: 'SIGN_IN_FINISHED',
          provider: 'claude',
          outcome: 'failed',
          failure,
        },
      ]),
      'claude'
    )
  ).toEqual({kind: 'failed', failure})

  const otherAccount = {email: 'kim@example.com', plan: 'Pro'}

  expect(
    cardOf(
      fold([
        snapshot,
        signedOut,
        step,
        {
          type: 'SIGN_IN_FINISHED',
          provider: 'claude',
          outcome: 'connected',
          account: otherAccount,
        },
        {...signedOut, status: 'ready', account: otherAccount},
      ]),
      'claude'
    )
  ).toEqual({kind: 'connected', account: otherAccount})
})

it('notes a different account only when signing in again switched it', () => {
  expect(switchedAccount(account.email, account)).toBe(false)
  expect(switchedAccount('kim@example.com', account)).toBe(true)
  expect(switchedAccount(null, account)).toBe(false)
})
