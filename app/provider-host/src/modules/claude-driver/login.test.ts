import {expect, it} from 'vitest'

import {claudeEnvironment} from './environment'
import {startLogin} from './login'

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
