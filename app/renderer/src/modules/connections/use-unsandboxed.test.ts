import type {ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'
import {expect, it} from 'vitest'

import {unsandboxed} from './use-unsandboxed'

function status(
  provider: ProviderStatus['provider'],
  sandbox: ProviderStatus['sandbox']
): ProviderStatus {
  return {
    provider,
    status: 'ready',
    account: null,
    capabilities: CAPABILITIES[provider],
    sandbox,
    signedOutBy: null,
    program: null,
  }
}

it('keeps each Provider whose Sandbox can’t run, with its reason, and drops one whose Sandbox runs or isn’t probed yet', () => {
  expect(
    unsandboxed([
      status('claude', {available: false, reason: 'helpers-missing'}),
      status('chatgpt', {available: true}),
    ])
  ).toEqual([{provider: 'claude', reason: 'helpers-missing'}])
  expect(
    unsandboxed([
      status('claude', null),
      status('chatgpt', {available: false, reason: 'update-windows'}),
    ])
  ).toEqual([{provider: 'chatgpt', reason: 'update-windows'}])
})
