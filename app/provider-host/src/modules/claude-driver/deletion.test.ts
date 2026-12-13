import os from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'

import {createSessionDeletion} from './deletion'

const HOME = path.join(os.tmpdir(), 'home')
const CONFIG = path.join(os.tmpdir(), 'providers', 'claude')

function removing(env: NodeJS.ProcessEnv, refused: string[] = []) {
  const removed: [string, string | undefined][] = []

  const deleteSessions = createSessionDeletion({
    env,
    home: HOME,
    remove: async sessionId => {
      removed.push([sessionId, env.CLAUDE_CONFIG_DIR])

      if (refused.includes(sessionId)) {
        throw new Error(
          `Session ${sessionId} not found in any project directory`
        )
      }
    },
  })

  return {removed, deleteSessions}
}

it.each([{hostHas: {CLAUDE_CONFIG_DIR: '/elsewhere'}}, {hostHas: {}}])(
  'deletes each session with the config folder pinned to the Provider’s own, goes on past one it can’t, then gives the host back $hostHas',
  async ({hostHas}) => {
    const env: NodeJS.ProcessEnv = {...hostHas}
    const {removed, deleteSessions} = removing(env, ['gone'])

    await deleteSessions({
      sessionIds: ['gone', 'kept'],
      vendorProgram: {program: null, configDir: CONFIG},
    })

    expect(removed).toEqual([
      ['gone', CONFIG],
      ['kept', CONFIG],
    ])
    expect(env).toStrictEqual(hostHas)
  }
)

it('deletes nothing when the folder is relative or the user’s own ~/.claude', async () => {
  const env: NodeJS.ProcessEnv = {}
  const {removed, deleteSessions} = removing(env)

  for (const configDir of ['providers/claude', path.join(HOME, '.claude/')]) {
    await deleteSessions({
      sessionIds: ['s'],
      vendorProgram: {program: null, configDir},
    })
  }

  expect(removed).toEqual([])
})

it('deletes one request’s sessions at a time, so each sees its own folder and the host’s comes back after both', async () => {
  const env: NodeJS.ProcessEnv = {}
  const removed: [string, string | undefined][] = []
  const held = Promise.withResolvers<void>()

  const deleteSessions = createSessionDeletion({
    env,
    home: HOME,
    remove: async sessionId => {
      removed.push([sessionId, env.CLAUDE_CONFIG_DIR])

      if (sessionId === 'first') await held.promise
    },
  })

  const first = deleteSessions({
    sessionIds: ['first'],
    vendorProgram: {program: null, configDir: CONFIG},
  })

  const second = deleteSessions({
    sessionIds: ['second'],
    vendorProgram: {program: null, configDir: `${CONFIG}-other`},
  })

  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })

  expect(removed).toEqual([['first', CONFIG]])

  held.resolve()
  await Promise.all([first, second])

  expect(removed).toEqual([
    ['first', CONFIG],
    ['second', `${CONFIG}-other`],
  ])
  expect(env).toStrictEqual({})
})
