import type {AppEvent} from '@uz/contract/events'
import type {Layout} from '@uz/contract/layout'

import {LayoutProvider} from '#modules/layout/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain} from '../fake-main'
import {OutsideSandboxNotice} from './OutsideSandboxNotice'

async function renderNotice(layout: Partial<Layout> = {}) {
  const main = fakeMain({layout})
  globalThis.window.uz = main

  await render(
    <LayoutProvider>
      <OutsideSandboxNotice />
    </LayoutProvider>
  )

  return main
}

const blocked: AppEvent = {
  type: 'OUTSIDE_SANDBOX_BLOCKED',
  treeId: crypto.randomUUID(),
  replyId: crypto.randomUUID(),
  provider: 'chatgpt',
  emptyDrives: ['D:'],
}

function notice() {
  return page.getByRole('dialog', {
    name: 'Commands can’t run outside the Sandbox here',
  })
}

it('tells the user when an empty drive kept a command they let out from running, and saves that Provider beside those already told, until Got it', async () => {
  const main = await renderNotice({outsideSandboxNoticeShownFor: ['claude']})

  main.emit(blocked)

  await expect
    .element(notice())
    .toHaveAccessibleDescription(
      'Drive D: has nothing in it, like a disc drive with no disc or a card reader with no card. While it’s empty, ChatGPT can’t run a command outside the Sandbox on this computer. Commands inside the Sandbox still work.'
    )
  expect(main.sent).toEqual([
    {
      type: 'layout.update',
      changes: {outsideSandboxNoticeShownFor: ['claude', 'chatgpt']},
    },
  ])

  await page.getByRole('button', {name: 'Got it'}).click()

  await expect.element(notice()).not.toBeInTheDocument()
})
