import type {AppServer} from './app-server'
import type {Method, ResponseOf} from './wire'
import type {SignInRequest} from '@uz/contract/host'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {createCodexSignOut} from './sign-out'

const VENDOR_PROGRAM = fromPartial<SignInRequest>({configDir: '/codex-home'})

function signingOut(logout: () => Promise<ResponseOf<'account/logout'>>) {
  const steps: string[] = []

  const signOut = createCodexSignOut({
    closeAppServers: async () => {
      steps.push('closing')
      // An app-server takes a while to exit once its input ends.
      await new Promise(resolve => {
        setTimeout(resolve, 0)
      })
      steps.push('closed')
    },
    open: async vendorProgram => {
      steps.push(`open ${vendorProgram.configDir}`)

      return fromPartial<AppServer>({
        request: async (method: Method) => {
          steps.push(method)

          return logout()
        },
        close: async () => {
          steps.push('close')
        },
      })
    },
  })

  return {steps, signedOut: signOut(VENDOR_PROGRAM)}
}

it('signs out on an app-server of its own, opened once the warm ones have closed, and closes it', async () => {
  const {steps, signedOut} = signingOut(async () => ({}))

  await signedOut

  expect(steps).toEqual([
    'closing',
    'closed',
    'open /codex-home',
    'account/logout',
    'close',
  ])
})

it('fails a sign-out with Codex’s words, still closing its app-server', async () => {
  const {steps, signedOut} = signingOut(async () => {
    throw new Error('logout failed: Permission denied')
  })

  await expect(signedOut).rejects.toThrow('logout failed: Permission denied')
  expect(steps.at(-1)).toBe('close')
})
