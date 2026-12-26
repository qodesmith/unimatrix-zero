import type {CommandOutcome} from '@uz/contract/commands'
import type {Layout} from '@uz/contract/layout'

import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {expect, it} from 'vitest'

import {createOptimisticStore} from './main'

type Outcome = CommandOutcome<'layout.update'>

const REFUSED: Outcome = {
  ok: false,
  error: {code: 'handler-failed', message: 'The disk is full.'},
}

function changing() {
  const layout = createOptimisticStore<Layout>(DEFAULT_LAYOUT)

  function change(changes: Partial<Layout>) {
    const answer = Promise.withResolvers<Outcome>()
    const done = layout.update(changes, async () => answer.promise)

    return async (outcome: Outcome) => {
      answer.resolve(outcome)
      await done
    }
  }

  return {layout, change}
}

it('shows a change at once, and takes back only its keys when main refuses it', async () => {
  const {layout, change} = changing()
  const answerSidebar = change({sidebarOpen: false})
  const answerWidth = change({sidebarWidth: 400})

  expect(layout.store.state).toMatchObject({
    sidebarOpen: false,
    sidebarWidth: 400,
  })

  await answerSidebar(REFUSED)

  expect(layout.store.state).toMatchObject({
    sidebarOpen: true,
    sidebarWidth: 400,
  })

  await answerWidth({ok: true, value: {...DEFAULT_LAYOUT, sidebarWidth: 400}})

  expect(layout.store.state.sidebarWidth).toBe(400)
})

it('keeps a newer change while an older one is answered', async () => {
  const {layout, change} = changing()
  const answerFirst = change({sidebarWidth: 400})
  change({sidebarWidth: 500})

  await answerFirst({ok: true, value: {...DEFAULT_LAYOUT, sidebarWidth: 400}})

  expect(layout.store.state.sidebarWidth).toBe(500)
})

it('keeps the newest answer when an older one comes after it', async () => {
  const {layout, change} = changing()
  const answerFirst = change({sidebarWidth: 400})
  const answerSecond = change({sidebarWidth: 500})

  await answerSecond({ok: true, value: {...DEFAULT_LAYOUT, sidebarWidth: 500}})
  await answerFirst({ok: true, value: {...DEFAULT_LAYOUT, sidebarWidth: 400}})

  expect(layout.store.state.sidebarWidth).toBe(500)
})

it('takes what main says changed elsewhere, under a change main hasn’t answered', () => {
  const {layout, change} = changing()
  change({sidebarWidth: 500})

  layout.confirm({...DEFAULT_LAYOUT, sidebarOpen: false, sidebarWidth: 300})

  expect(layout.store.state).toMatchObject({
    sidebarOpen: false,
    sidebarWidth: 500,
  })
})
