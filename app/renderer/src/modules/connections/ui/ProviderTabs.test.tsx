import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {ConnectionsProvider, ProviderTabs, useConnections} from '../main'

const account = {email: 'sam@example.com', plan: 'Max'}

const SIGN_OUT =
  'Ends your sign-in. Claude stays set up; sign in again to pick up where you left off.'

const REMOVE =
  'Removes Claude from this app. Your Trees stay. You can download Claude again later.'

function claudeStatus(changes: Partial<ProviderStatus> = {}): ProviderStatus {
  return {
    provider: 'claude',
    status: 'ready',
    account,
    capabilities: CAPABILITIES.claude,
    sandbox: null,
    signedOutBy: null,
    program: null,
    ...changes,
  }
}

interface FakeMainOptions {
  running?: number
  refuse?: Command['type']
}

function Tabs() {
  return (
    <ProviderTabs
      connections={useConnections()}
      providerSettings={() => null}
      usage={() => null}
    />
  )
}

async function renderTabs(
  claude: ProviderStatus,
  {running = 0, refuse}: FakeMainOptions = {}
) {
  const sent: Command[] = []
  const listeners: ((event: AppEvent) => void)[] = []

  const bridge: Bridge = {
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === refuse) {
        return {
          ok: false,
          error: {
            code: 'handler-failed',
            message: 'Claude is busy. Try again.',
          },
        }
      }

      return command.type === 'provider.running-replies'
        ? {ok: true, value: {count: running}}
        : {ok: true, value: {}}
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
          claude,
          {
            provider: 'chatgpt',
            status: 'not-connected',
            account: null,
            capabilities: null,
            sandbox: null,
            signedOutBy: null,
            program: null,
          },
        ],
        models: {claude: [], chatgpt: []},
        usage: {claude: null, chatgpt: null},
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
        disk: {level: 'ok'},
        crash: null,
      })

      return () => undefined
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  globalThis.window.uz = bridge

  await render(
    <ConnectionsProvider>
      <Tabs />
    </ConnectionsProvider>
  )

  function tell(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  function sentOf(type: Command['type']) {
    return sent.filter(command => command.type === type)
  }

  return {sentOf, tell}
}

const signOut = {type: 'provider.sign-out', provider: 'claude'} as const

it('signs out at once while no Reply runs, then offers to sign in again, with Remove below', async () => {
  const main = await renderTabs(claudeStatus())
  const tab = page.getByRole('tabpanel', {name: 'Claude'})
  await expect.element(tab.getByText(SIGN_OUT)).toBeVisible()

  await tab.getByRole('button', {name: 'Sign out'}).click()

  await expect.poll(() => main.sentOf('provider.sign-out')).toEqual([signOut])
  expect(page.getByRole('alertdialog').query()).toBeNull()

  main.tell({
    type: 'PROVIDER_STATUS',
    ...claudeStatus({status: 'signed-out', signedOutBy: 'user'}),
  })

  await expect
    .element(
      tab.getByText(
        'You signed out of Claude as sam@example.com. Sign in again to pick up where you left off.'
      )
    )
    .toBeVisible()
  await expect
    .element(tab.getByRole('button', {name: 'Sign in again'}))
    .toBeVisible()
  await expect
    .element(tab.getByRole('button', {name: 'Remove Claude…'}))
    .toBeVisible()
  await expect
    .element(tab.getByRole('button', {name: 'Sign out'}))
    .not.toBeInTheDocument()
})

it('asks before signing out while Replies run, and signs out only once confirmed', async () => {
  const main = await renderTabs(claudeStatus(), {running: 2})
  const signOutButton = page.getByRole('button', {name: 'Sign out'})
  const dialog = page.getByRole('alertdialog', {name: 'Sign out of Claude?'})

  await signOutButton.click()
  await expect
    .element(dialog.getByText('2 Replies are running. Signing out stops them.'))
    .toBeVisible()
  await dialog.getByRole('button', {name: 'Cancel'}).click()
  await expect.element(dialog).not.toBeInTheDocument()

  await signOutButton.click()
  await dialog.getByRole('button', {name: 'Sign out'}).click()

  await expect.poll(() => main.sentOf('provider.sign-out')).toEqual([signOut])
})

it('shows main’s refusal to sign out', async () => {
  await renderTabs(claudeStatus(), {refuse: 'provider.sign-out'})

  await page.getByRole('button', {name: 'Sign out'}).click()

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Claude is busy. Try again.')
})

it('always asks before removing, says how many Replies run, and goes back to Connect once removed', async () => {
  const main = await renderTabs(claudeStatus(), {running: 1})
  const dialog = page.getByRole('alertdialog', {name: 'Remove Claude?'})

  await page.getByRole('button', {name: 'Remove Claude…'}).click()

  await expect.element(dialog.getByText(REMOVE)).toBeVisible()
  await expect
    .element(dialog.getByText('1 Reply is running. Removing Claude stops it.'))
    .toBeVisible()
  expect(main.sentOf('provider.remove')).toEqual([])

  await dialog.getByRole('button', {name: 'Remove Claude'}).click()
  await expect
    .poll(() => main.sentOf('provider.remove'))
    .toEqual([{type: 'provider.remove', provider: 'claude'}])

  main.tell({
    type: 'PROVIDER_STATUS',
    ...claudeStatus({status: 'not-connected', account: null}),
  })

  await expect.element(dialog).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('button', {name: 'Connect Claude'}))
    .toBeVisible()
  await expect
    .element(page.getByRole('button', {name: 'Remove Claude…'}))
    .not.toBeInTheDocument()
})

it('removes a signed-out Provider, and shows main’s refusal in the dialog', async () => {
  const main = await renderTabs(
    claudeStatus({status: 'signed-out', signedOutBy: 'expiry'}),
    {refuse: 'provider.remove'}
  )

  const dialog = page.getByRole('alertdialog', {name: 'Remove Claude?'})

  await page.getByRole('button', {name: 'Remove Claude…'}).click()
  await dialog.getByRole('button', {name: 'Remove Claude'}).click()

  await expect
    .element(dialog.getByRole('alert'))
    .toHaveTextContent('Claude is busy. Try again.')
  expect(main.sentOf('provider.remove')).toHaveLength(1)
})
