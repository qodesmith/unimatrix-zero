import type {Bridge} from '@uz/contract/bridge'
import type {Command, ReportProblem} from '@uz/contract/commands'
import type {Crash} from '@uz/contract/diagnostics'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderStatus} from '@uz/contract/providers'
import type {DiskSpace} from '@uz/contract/storage'

import {ConnectionsProvider} from '#modules/connections/main'
import {SettingsProvider, useSettingsSheet} from '#modules/settings/main'
import {goOffline, goOnline} from '#modules/test-online/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {Button} from '#shadcn/ui/button'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {GIB} from '@uz/contract/sizes'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {beforeEach, expect, it, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {BandsProvider, CanvasBand} from '../main'

const NOW = Date.parse('2026-11-01T12:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']})
  vi.setSystemTime(NOW)
})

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
    signedOutBy: status === 'signed-out' ? 'expiry' : null,
    program: null,
  }
}

function SettingsSheetOpen() {
  const sheet = useSettingsSheet()

  return (
    sheet.open && (
      <div className="mt-16">
        <p>Settings open on {sheet.section}</p>
        <Button onClick={() => sheet.setOpen(false)}>Close</Button>
      </div>
    )
  )
}

async function renderBand(
  claude: ProviderStatus,
  disk: DiskSpace = {level: 'ok'},
  crash: Crash | null = null,
  problems: ReportProblem[] = []
) {
  const sent: Command[] = []
  const listeners: ((event: AppEvent) => void)[] = []

  const bridge: Bridge = {
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === 'reports.problems') {
        return {ok: true, value: {problems}}
      }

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
        disk,
        crash,
      })

      return () => undefined
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  globalThis.window.uz = bridge

  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsProvider>
        <ConnectionsProvider>
          <BandsProvider>
            <CanvasBand />
            <SettingsSheetOpen />
          </BandsProvider>
        </ConnectionsProvider>
      </SettingsProvider>
    </QueryClientProvider>
  )

  function tell(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  return {sent, tell}
}

it('says the app is offline, and goes once the connection is back', async () => {
  await renderBand(claudeStatus('ready'))
  goOffline()

  await expect.element(page.getByText('You’re offline.')).toBeVisible()

  goOnline()
  await expect.element(page.getByRole('status')).not.toBeInTheDocument()
})

it('signs a signed-out Provider in again from the band, following the steps in a dialog, as another account', async () => {
  const main = await renderBand(claudeStatus('signed-out'))

  await expect
    .element(page.getByText('Claude needs you to sign in again.'))
    .toBeVisible()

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
  await expect
    .element(
      dialog.getByText(
        'That’s a different account from before. Your Trees carry on with it, and usage now counts against this account.'
      )
    )
    .toBeVisible()
  await dialog.getByRole('button', {name: 'Done'}).click()
  await expect.element(dialog).not.toBeInTheDocument()
  await expect.element(page.getByRole('status')).not.toBeInTheDocument()
})

it('stops signing in again when its dialog is closed midway', async () => {
  const main = await renderBand(claudeStatus('signed-out'))
  await page.getByRole('button', {name: 'Sign in again'}).click()
  main.tell({type: 'SIGN_IN_STEP', provider: 'claude', step: 'get-ready'})
  await expect.element(page.getByRole('dialog')).toBeVisible()

  await userEvent.keyboard('{Escape}')

  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
  expect(main.sent).toContainEqual({type: 'sign-in.cancel', provider: 'claude'})
})

it('dismisses a low disk band but not a critical one, and opens Settings → Storage from either', async () => {
  const main = await renderBand(claudeStatus('ready'), {
    level: 'low',
    free: 3 * GIB,
  })

  const band = page.getByRole('status')
  const settings = page.getByText('Settings open on Storage')
  await expect.element(band).toBeVisible()

  await page.getByRole('button', {name: 'See what’s using space →'}).click()
  await expect.element(settings).toBeVisible()
  await page.getByRole('button', {name: 'Close'}).click()

  await page.getByRole('button', {name: 'Dismiss'}).click()
  await expect.element(band).not.toBeInTheDocument()

  main.tell({
    type: 'DISK_SPACE_CHANGED',
    disk: {level: 'critical', free: GIB / 2},
  })
  await expect.element(band).toBeVisible()
  await expect
    .element(page.getByRole('button', {name: 'Dismiss'}))
    .not.toBeInTheDocument()

  await page.getByRole('button', {name: 'See what’s using space →'}).click()
  await expect.element(settings).toBeVisible()
})

it('dismisses a crash band, telling main, and shows the next band', async () => {
  const main = await renderBand(
    claudeStatus('ready'),
    {level: 'low', free: 3 * GIB},
    {process: 'main'}
  )

  await expect
    .element(page.getByText('Unimatrix Zero quit unexpectedly last time.'))
    .toBeVisible()
  await page.getByRole('button', {name: 'Dismiss'}).click()

  expect(main.sent).toContainEqual({type: 'diagnostics.dismiss-crash'})
  await expect
    .element(page.getByText('Your disk is almost full (3 GiB left).'))
    .toBeVisible()
})

it('downloads a program that won’t start again from the band, then follows the download', async () => {
  const wontStart: ProviderStatus = {
    ...claudeStatus('failed'),
    program: {state: 'wont-start'},
  }

  const main = await renderBand(wontStart)

  await expect.element(page.getByText('Claude couldn’t start.')).toBeVisible()
  await page.getByRole('button', {name: 'Download Claude again'}).click()
  expect(main.sent).toContainEqual({
    type: 'provider.download-again',
    provider: 'claude',
  })

  main.tell({
    type: 'PROVIDER_STATUS',
    ...wontStart,
    program: {
      state: 'downloading',
      progress: {receivedBytes: 30, totalBytes: 100},
    },
  })

  await expect.element(page.getByText('Downloading Claude… 30%')).toBeVisible()
  await expect
    .element(page.getByRole('button', {name: 'Download Claude again'}))
    .not.toBeInTheDocument()
})

function crashOf(
  process: ReportProblem['process'],
  fingerprint: string,
  minutes: number
): ReportProblem {
  return {
    at: new Date(NOW - minutes * 60_000).toISOString(),
    process,
    provider: null,
    fatal: true,
    errorClass: null,
    code: null,
    fingerprint,
    reported: null,
  }
}

it('offers to report a crash, opening on the newest crash of the process that crashed', async () => {
  await renderBand(
    claudeStatus('ready'),
    {level: 'ok'},
    {process: 'renderer'},
    [crashOf('main', 'fp-00000001', 1), crashOf('renderer', 'fp-00000002', 3)]
  )

  await page.getByRole('button', {name: 'Report a problem…'}).click()

  await expect
    .element(
      page
        .getByRole('combobox', {name: 'What went wrong?'})
        .getByText('The window crashed · 3 minutes ago', {exact: true})
    )
    .toBeVisible()
})
