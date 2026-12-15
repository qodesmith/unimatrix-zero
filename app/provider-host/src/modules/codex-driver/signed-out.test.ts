import type {AppServer} from './app-server'
import type {RunFinished} from './replies'
import type {Method, ParamsOf, ResponseOf} from './wire'
import type {RunFailure} from '@uz/contract/turns'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {signedOutIf} from './signed-out'

const ids = {treeId: 't1', replyId: 'r1'}

const MESSAGE = 'workspace routing discovery unauthorized (401)'

function failed(code: RunFailure['code']): RunFinished {
  return {
    ...ids,
    type: 'RUN_FINISHED',
    status: 'failed',
    failure: {code, message: MESSAGE},
  }
}

type Read = ResponseOf<'account/read'>['account'] | Error

function server(account: Read) {
  const reads: {method: Method; params: ParamsOf<Method>}[] = []

  const fake = fromPartial<AppServer>({
    request: async (method: Method, params: ParamsOf<Method>) => {
      reads.push({method, params})

      if (account instanceof Error) throw account

      return {account}
    },
  })

  return {fake, reads}
}

const SIGNED_IN: Read = {
  type: 'chatgpt',
  email: 'sam@example.com',
  planType: 'plus',
}

it.each<RunFailure['code']>(['connection-lost', 'provider-error'])(
  'names a turn failed as %s signed out when Codex then has no account, reading it without a refresh',
  async code => {
    const {fake, reads} = server(null)

    expect(await signedOutIf(fake, failed(code))).toEqual({
      ...failed(code),
      failure: {code: 'signed-out', message: MESSAGE},
    })
    expect(reads).toEqual([
      {method: 'account/read', params: {refreshToken: false}},
    ])
  }
)

it.each<[string, Read]>([
  ['Codex still has the account', SIGNED_IN],
  ['Codex can’t be asked', new Error('Codex stopped before it answered.')],
])('leaves a lost connection as it is when %s', async (_, account) => {
  const lost = failed('connection-lost')

  expect(await signedOutIf(server(account).fake, lost)).toBe(lost)
})

it('asks nothing after a turn that failed for a reason a sign-in can’t cause', async () => {
  const {fake, reads} = server(null)
  const tooLong = failed('too-long')

  expect(await signedOutIf(fake, tooLong)).toBe(tooLong)
  expect(reads).toEqual([])
})
