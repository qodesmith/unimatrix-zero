import type {Layout} from '@uz/contract/layout'

import {LayoutProvider} from '#modules/layout/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain} from '../fake-main'
import {SandboxNoticeProvider} from './SandboxNotice'

async function renderNotice(layout: Partial<Layout> = {}) {
  const main = fakeMain({layout})
  globalThis.window.uz = main

  await render(
    <LayoutProvider>
      <SandboxNoticeProvider>{null}</SandboxNoticeProvider>
    </LayoutProvider>
  )

  return main
}

function notice() {
  return page.getByRole('dialog', {
    name: 'Commands can reach more on this computer',
  })
}

it('tells the user when a Reply’s own probe finds a Provider’s Sandbox off, under that Reply’s mode, and saves that Provider beside those already told', async () => {
  const main = await renderNotice({sandboxNoticeShownFor: ['claude']})

  main.publish({
    type: 'SANDBOX_OFF_AT_REPLY',
    provider: 'chatgpt',
    reason: 'drive-out-of-reach',
    permissionMode: 'auto',
  })

  await expect
    .element(notice())
    .toHaveAccessibleDescription(
      'On this computer, ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Disconnect the network drive or take out the disc, and ChatGPT’s will be. Under Auto, the Reviewer still decides before a command runs.'
    )
  expect(main.sent).toEqual([
    {
      type: 'layout.update',
      changes: {sandboxNoticeShownFor: ['claude', 'chatgpt']},
    },
  ])
})
