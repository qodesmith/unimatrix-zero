import type {AppEvent} from '@uz/contract/events'

import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {expect, it} from 'vitest'

import {NOT_LOADED, applyConnectionEvent, cardOf, withFailure} from './cards'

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
    },
    {
      provider: 'chatgpt',
      status: 'not-connected',
      account: null,
      capabilities: null,
    },
  ],
  models: {claude: [], chatgpt: []},
  lastModel: null,
  signIn: null,
  settings: DEFAULT_SETTINGS,
  systemPrompts: {entries: [...PRESETS]},
  mcpServers: {entries: []},
  mcpServerStatus: [],
  missingPrograms: [],
  skills: {folders: [], plugins: []},
  layout: DEFAULT_LAYOUT,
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

it('lists no paste step on another Provider’s connect', () => {
  const state = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'paste-code', url},
    {type: 'SIGN_IN_STEP', provider: 'chatgpt', step: 'check-plan'},
  ])

  expect(cardOf(state, 'chatgpt')).toMatchObject({
    kind: 'connecting',
    pasting: false,
  })
})

it('shows a failure until connecting starts again', () => {
  const failure = {reason: 'plan-refused', message: 'No plan.'} as const

  const failed = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'check-plan'},
    {type: 'SIGN_IN_FINISHED', provider: 'claude', outcome: 'failed', failure},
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

it('drops a failure when a SNAPSHOT arrives', () => {
  const state = fold([
    snapshot,
    {type: 'SIGN_IN_STEP', provider: 'claude', step: 'check-plan'},
    {
      type: 'SIGN_IN_FINISHED',
      provider: 'claude',
      outcome: 'failed',
      failure: {reason: 'plan-refused', message: 'No plan.'},
    },
    snapshot,
  ])

  expect(cardOf(state, 'claude')).toEqual({kind: 'idle'})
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
