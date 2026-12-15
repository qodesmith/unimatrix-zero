import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderStatus} from '@uz/contract/providers'

import {ConnectionsProvider} from '#modules/connections/main'
import {goOffline, goOnline} from '#modules/test-online/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {CanvasBand} from '../main'

const account = {email: 'sam@example.com', plan: 'Max'}

const otherAccount = {email: 'kim@example.com', plan: 'Pro'}

const url = 'https://claude.com/cai/oauth/authorize?code=true&state=s'

function claudeStatus(
  status: ProviderStatus['status'],
  signedInAs = account
): ProviderStatus {
  return {
    provider: 'claude',
    status,
    account: signedInAs,
    capabilities: CAPABILITIES.claude,
    sandbox: null,
  }
}

async function renderBand(claude: ProviderStatus['status']) {
  const sent: Command[] = []
  const listeners: ((event: AppEvent) => void)[] = []

  const bridge: Bridge = {
    send: (async (command: Command) => {
      sent.push(command)

      return {ok: true, value: null}
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.push(listener)
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: [],
        approvals: [],
        adminAsks: [],
        providers: [
          claudeStatus(claude),
          {
            provider: 'chatgpt',
            status: 'not-connected',
            account: null,
            capabilities: null,
            sandbox: null,
          },
        ],
        models: {claude: [], chatgpt: []},
        lastModel: null,
        signIn: null,
        settings: DEFAULT_SETTINGS,
        systemPrompts: {entries: [...PRESETS]},
        mcpServers: {entries: []},
        mcpServerStatus: [],
        missingPrograms: [],
        skills: {folders: [], plugins: []},
        layout: DEFAULT_LAYOUT,
        themes: BUILT_IN_THEMES,
      })

      return () => undefined
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  globalThis.window.uz = bridge

  await render(
    <ConnectionsProvider>
      <CanvasBand />
    </ConnectionsProvider>
  )

  function tell(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  return {sent, tell}
}

it('says the app is offline, and goes once the connection is back', async () => {
  await renderBand('ready')
  goOffline()

  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(
      'You’re offline. Sending waits for the connection. Browsing, search, Exports and Archives still work.'
    )

  goOnline()
  await expect.element(page.getByRole('status')).not.toBeInTheDocument()
})

it('says while a Provider restarts that sending waits until it’s ready', async () => {
  const main = await renderBand('restarting')

  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(
      'Claude stopped unexpectedly and is starting again. Sending waits until it’s ready.'
    )

  main.tell({type: 'PROVIDER_STATUS', ...claudeStatus('ready')})
  await expect.element(page.getByRole('status')).not.toBeInTheDocument()
})

it('signs a signed-out Provider in again from the band, following the steps in a dialog, as another account', async () => {
  const main = await renderBand('signed-out')

  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(
      'Claude needs you to sign in again. Sign-ins expire every few weeks. Nothing is lost.'
    )

  await page.getByRole('button', {name: 'Sign in again'}).click()
  expect(main.sent).toContainEqual({
    type: 'provider.connect',
    provider: 'claude',
  })

  main.tell({
    type: 'SIGN_IN_STEP',
    provider: 'claude',
    step: 'sign-in-page',
    url,
  })

  const dialog = page.getByRole('dialog', {name: 'Sign in to Claude again'})
  await expect
    .element(dialog.getByText('Sign in on Claude’s page'))
    .toBeVisible()

  main.tell({
    type: 'SIGN_IN_FINISHED',
    provider: 'claude',
    outcome: 'connected',
    account: otherAccount,
  })
  main.tell({type: 'PROVIDER_STATUS', ...claudeStatus('ready', otherAccount)})

  await expect
    .element(dialog.getByRole('status'))
    .toHaveTextContent('Signed in as kim@example.com · Claude Pro')
  await dialog.getByRole('button', {name: 'Done'}).click()
  await expect.element(dialog).not.toBeInTheDocument()
  await expect.element(page.getByRole('status')).not.toBeInTheDocument()
})

it('stops signing in again when its dialog is closed midway', async () => {
  const main = await renderBand('signed-out')
  await page.getByRole('button', {name: 'Sign in again'}).click()
  main.tell({type: 'SIGN_IN_STEP', provider: 'claude', step: 'get-ready'})
  await expect.element(page.getByRole('dialog')).toBeVisible()

  await userEvent.keyboard('{Escape}')

  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  expect(main.sent).toContainEqual({type: 'sign-in.cancel', provider: 'claude'})
})
