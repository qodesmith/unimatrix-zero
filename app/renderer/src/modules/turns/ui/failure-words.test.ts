import type {ProviderStatus} from '@uz/contract/providers'
import type {RunFailure} from '@uz/contract/turns'

import {afterEach, expect, it, vi} from 'vitest'

import {
  describeFailure,
  heldOnce,
  retriesOffered,
  retryHeldBecause,
  retryHeldForSignIn,
  retryOption,
  stoppedLine,
} from './failure-words'

const NOW = Date.parse('2026-10-19T12:00:00.000Z')

afterEach(() => {
  vi.unstubAllEnvs()
})

it.each([
  [
    {code: 'program-crashed', message: 'exit 137'},
    'Claude stopped unexpectedly',
  ],
  [{code: 'host-crashed', message: 'exit 1'}, 'Claude stopped unexpectedly'],
  [{code: 'disk-full', message: 'ENOSPC'}, 'Disk full'],
  [
    {code: 'host-unreachable', message: 'no reply in 5s'},
    'Claude could not be reached',
  ],
  [
    {code: 'provider-error', message: 'Overloaded, try again later'},
    'Overloaded, try again later',
  ],
  [{code: 'driver-error', message: 'Bad frame'}, 'Bad frame'],
  [
    {code: 'needs-app-update', message: 'Model needs Codex 0.50'},
    'Needs an app update',
  ],
  [{code: 'limit-reached', message: '5-hour limit'}, 'Limit reached'],
  [
    {code: 'too-long', message: 'Prompt is too long'},
    'Too long for the Context window',
  ],
  [
    {code: 'signed-out', message: 'Failed to authenticate'},
    'Signed out of Claude',
  ],
  [
    {code: 'org-not-allowed', message: 'OAuth not allowed'},
    'Your organization doesn’t allow this account to use Claude here · ask its admin',
  ],
  [
    {code: 'account-on-hold', message: 'Account on hold'},
    'Your Claude account is on hold · check it on Claude’s website',
  ],
  [
    {code: 'needs-verification', message: 'Verify'},
    'Claude needs you to verify your account · do that on Claude’s website, then Retry',
  ],
  [
    {code: 'program-wont-start', message: 'spawn ENOENT'},
    'Claude couldn’t start · Download Claude again, then Retry',
  ],
] satisfies [RunFailure, string][])(
  'says why a Reply failed: %o reads "%s"',
  (failure, line) => {
    expect(describeFailure(failure, 'claude', NOW)).toBe(line)
  }
)

it.each([
  [null, 'Stopped'],
  [
    {code: 'provider-removed', message: 'Removed'},
    'Stopped: you removed Claude',
  ],
  [
    {code: 'provider-signed-out', message: 'Signed out'},
    'Stopped: you signed out of Claude',
  ],
] satisfies [RunFailure | null, string][])(
  'says why a Reply stopped: %o reads "%s"',
  (failure, line) => {
    expect(stoppedLine(failure, 'claude')).toBe(line)
  }
)

function limit(resetsAt?: string): RunFailure {
  return {code: 'limit-reached', message: '5-hour limit', resetsAt}
}

it('says when a reached limit lifts, in local time', () => {
  vi.stubEnv('TZ', 'Asia/Kolkata')

  expect(
    describeFailure(limit('2026-10-19T15:05:00.000Z'), 'claude', NOW)
  ).toBe('Limit reached · back at 8:35pm')
})

it('says only that the limit was reached once its reset has passed', () => {
  expect(
    describeFailure(limit('2026-10-19T11:59:00.000Z'), 'claude', NOW)
  ).toBe('Limit reached')
})

it.each([
  [
    'before its reset',
    '2026-10-19T15:05:00.000Z',
    {retryWith: true, retry: false},
  ],
  [
    'after its reset',
    '2026-10-19T11:59:00.000Z',
    {retryWith: false, retry: true},
  ],
  [
    'with no reset, such as a credit balance too low',
    undefined,
    {retryWith: true, retry: true},
  ],
])('offers, for a reached limit %s, %o', (_, resetsAt, offered) => {
  expect(retriesOffered(limit(resetsAt), NOW)).toEqual(offered)
})

it('offers only plain Retry for a failure other than a limit', () => {
  expect(
    retriesOffered({code: 'connection-lost', message: 'ECONNRESET'}, NOW)
  ).toEqual({retryWith: false, retry: true})
})

it.each([
  ['not-connected', 'Connect Claude to retry'],
  ['starting', 'Claude is starting…'],
  ['restarting', 'Claude is starting…'],
  ['failed', 'Claude isn’t running'],
] satisfies [ProviderStatus['status'], string][])(
  'holds Retry while Claude is %s: "%s"',
  (status, reason) => {
    expect(retryHeldBecause(true, status, 'claude')).toBe(reason)
  }
)

it.each([
  ['signed out', true, 'signed-out', true],
  ['signed out while offline', false, 'signed-out', false],
  ['not connected', true, 'not-connected', false],
] satisfies [string, boolean, ProviderStatus['status'], boolean][])(
  'opens sign-in from the words holding Retry while Claude is %s: %s',
  (_, online, status, opens) => {
    expect(retryHeldForSignIn(online, status)).toBe(opens)
  }
)

type Status = ProviderStatus['status']

function heldReasons(online: boolean, [other, own]: [Status, Status]) {
  const options = [
    retryOption(online, {
      label: 'Retry with GPT-6',
      provider: 'chatgpt',
      status: other,
    }),
    retryOption(online, {
      label: 'Retry',
      provider: 'claude',
      status: own,
    }),
  ]

  return heldOnce(options).map(({held}) => held)
}

it('says once that both Retry options wait while offline', () => {
  expect(heldReasons(false, ['ready', 'ready'])).toEqual([
    'Offline · Retry waits for the connection',
  ])
})

it('says each reason when the two Retry options are held for different ones', () => {
  expect(heldReasons(true, ['not-connected', 'starting'])).toEqual([
    'Connect ChatGPT to retry',
    'Claude is starting…',
  ])
})
