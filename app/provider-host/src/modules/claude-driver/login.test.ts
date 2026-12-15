import {expect, it} from 'vitest'

import {claudeEnvironment} from './environment'
import {fakeClaude} from './fake-claude'
import {signOut, startLogin} from './login'

it('reports a program that does not start', async () => {
  const {promise, resolve} = Promise.withResolvers<{
    code: number | null
    output: string
  }>()

  startLogin(
    {command: '/nowhere/claude', args: []},
    claudeEnvironment(process.env, '/nowhere/claude-home'),
    {
      onUrl: () => undefined,
      onExit: (code, output) => resolve({code, output}),
    }
  )
  const exit = await promise

  expect(exit.code).toBeNull()
  expect(exit.output).toContain('ENOENT')
})

async function signingOut(
  outcome: 'signs-out' | 'fails' | 'hangs',
  timeoutMs = 10_000
) {
  const claude = await fakeClaude()
  const env = claudeEnvironment(process.env, '/nowhere')

  try {
    await signOut(claude, {...env, FAKE_SIGN_OUT: outcome}, timeoutMs)

    return 'signed out'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  } finally {
    await claude.cleanUp()
  }
}

it('signs out once claude says it has', async () => {
  expect(await signingOut('signs-out')).toBe('signed out')
})

it('fails a sign-out with what claude said when it couldn’t', async () => {
  expect(await signingOut('fails')).toBe('Logout failed: Network error')
})

it('fails a sign-out that claude never finishes', async () => {
  expect(await signingOut('hangs', 200)).toBe(
    'Claude didn’t finish signing out.'
  )
})
