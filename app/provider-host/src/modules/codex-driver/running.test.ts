import type {AppServer} from './app-server'
import type {SignInRequest} from '@uz/contract/host'

import {heldIdle} from '#modules/test-idle/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {mcpConfigOf} from './mcp-servers'
import {createAppServers} from './running'

const VENDOR_PROGRAM = fromPartial<SignInRequest>({configDir: '/codex-home'})

function pool() {
  const idle = heldIdle()
  const exits: (() => void)[] = []
  const opened: AppServer[] = []

  const servers = createAppServers({
    async open() {
      const exit = Promise.withResolvers<undefined>()
      exits.push(() => exit.resolve(undefined))

      const server = fromPartial<AppServer>({
        exited: exit.promise,
        listen: () => () => undefined,
        close: async () => undefined,
      })

      opened.push(server)

      return server
    },
    whenIdle: idle.whenIdle,
    listen: () => undefined,
  })

  return {
    ...servers,
    idle,
    opened,
    exit: (at: number) => exits[at]?.(),
  }
}

async function stillPending(promise: Promise<unknown>) {
  return Promise.race([
    promise.then(() => false),
    new Promise(resolve => {
      setTimeout(resolve, 0, true)
    }),
  ])
}

it('starts the next app-server after an MCP sign-in only once the closed one has exited', async () => {
  const servers = pool()
  const first = await servers.claim(VENDOR_PROGRAM)

  first.threads.set('thread', {
    id: 'thread',
    model: 'gpt-5.5',
    config: fromPartial(
      mcpConfigOf([
        {
          id: 'remote',
          transport: {
            type: 'http',
            url: 'https://mcp.example.com',
            headers: {},
          },
        },
      ])
    ),
    turns: [],
    path: null,
  })
  servers.release(first)
  servers.mcpSignedIn('remote')

  const next = servers.claim(VENDOR_PROGRAM)

  expect(await stillPending(next)).toBe(true)
  expect(servers.opened).toHaveLength(1)

  servers.exit(0)

  expect((await next).server).toBe(servers.opened[1])
})

it('starts the next app-server after an idle close only once the closed one has exited', async () => {
  const servers = pool()
  servers.release(await servers.claim(VENDOR_PROGRAM))
  servers.idle.pass()

  const next = servers.claim(VENDOR_PROGRAM)

  expect(await stillPending(next)).toBe(true)
  expect(servers.opened).toHaveLength(1)

  servers.exit(0)

  expect((await next).server).toBe(servers.opened[1])
})

it('gives a Reply the app-server already taking work, with no wait', async () => {
  const servers = pool()
  const first = await servers.claim(VENDOR_PROGRAM)
  const second = servers.claim(VENDOR_PROGRAM)

  expect(await stillPending(second)).toBe(false)
  expect(await second).toBe(first)
})

it('closes the idle app-server for a sign-out, done once it has exited', async () => {
  const servers = pool()
  servers.release(await servers.claim(VENDOR_PROGRAM))

  const closed = servers.closeAll()

  expect(await stillPending(closed)).toBe(true)

  servers.exit(0)
  await closed

  await servers.claim(VENDOR_PROGRAM)
  expect(servers.opened).toHaveLength(2)
})

it('closes an app-server still writing for a sign-out once its Reply ends, without waiting on it', async () => {
  const servers = pool()
  const writing = await servers.claim(VENDOR_PROGRAM)

  expect(await stillPending(servers.closeAll())).toBe(false)

  servers.release(writing)
  const next = servers.claim(VENDOR_PROGRAM)
  servers.exit(0)

  expect((await next).server).toBe(servers.opened[1])
})
