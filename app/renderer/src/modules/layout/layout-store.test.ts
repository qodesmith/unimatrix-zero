import type {CommandOutcome} from '@uz/contract/commands'

import {expect, it} from 'vitest'

import {createLayoutStore, updateLayout} from './layout-store'

it('closes the sidebar at once, then opens it again when main refuses to save it', async () => {
  const store = createLayoutStore()
  const refusal = Promise.withResolvers<CommandOutcome<'layout.update'>>()

  const updating = updateLayout(
    store,
    {sidebarOpen: false},
    async () => refusal.promise
  )

  expect(store.state.sidebarOpen).toBe(false)

  refusal.resolve({
    ok: false,
    error: {code: 'handler-failed', message: 'The disk is full.'},
  })
  await updating

  expect(store.state.sidebarOpen).toBe(true)
})
