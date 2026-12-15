import type {ProviderStatus} from '@uz/contract/providers'
import type {RunFailure} from '@uz/contract/turns'

import {afterEach, expect, it, vi} from 'vitest'

import {
  describeFailure,
  retryHeldBecause,
  retryHeldForSignIn,
  stoppedLine,
} from './failure-words'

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
    expect(describeFailure(failure, 'claude')).toBe(line)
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

it('says when a reached limit lifts, in local time', () => {
  vi.stubEnv('TZ', 'Asia/Kolkata')

  expect(
    describeFailure(
      {
        code: 'limit-reached',
        message: '5-hour limit',
        resetsAt: '2026-10-19T15:05:00.000Z',
      },
      'claude'
    )
  ).toMatch(/^Limit reached · resets at (20|0?8):35\b/u)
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
