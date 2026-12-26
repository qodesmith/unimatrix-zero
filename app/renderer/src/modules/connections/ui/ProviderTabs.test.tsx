import type {CommandType} from '@uz/contract/commands'
import type {ProviderStatus} from '@uz/contract/providers'

import {
  fakeBridge,
  providerStatus,
  refusing,
  startingState,
} from '#modules/test-main/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {ConnectionsProvider, ProviderTabs} from '../main'

const account = {email: 'sam@example.com', plan: 'Max'}

const SIGN_OUT =
  'Ends your sign-in. Claude stays set up; sign in again to pick up where you left off.'

const REMOVE =
  'Removes Claude from this app. Your Trees stay. You can download Claude again later.'

function claudeStatus(changes: Partial<ProviderStatus> = {}) {
  return providerStatus('claude', {account, ...changes})
}

interface FakeMainOptions {
  running?: number
  refuse?: CommandType
}

function Tabs() {
  return <ProviderTabs providerSettings={() => null} usage={() => null} />
}

async function renderTabs(
  claude: ProviderStatus,
  {running = 0, refuse}: FakeMainOptions = {}
) {
  const main = fakeBridge({
    greeting: () =>
      startingState({
        providers: [
          claude,
          providerStatus('chatgpt', {status: 'not-connected'}),
        ],
      }),
    answers: {
      'provider.running-replies': () => ({ok: true, value: {count: running}}),
      'provider.sign-out': () => ({ok: true, value: {}}),
      'provider.remove': () => ({ok: true, value: {}}),
      ...refusing(refuse ? [refuse] : [], 'Claude is busy. Try again.'),
    },
  })

  globalThis.window.uz = main

  await render(
    <ConnectionsProvider>
      <Tabs />
    </ConnectionsProvider>
  )

  function sentOf(type: CommandType) {
    return main.sent.filter(command => command.type === type)
  }

  return {sentOf, tell: main.publish}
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
