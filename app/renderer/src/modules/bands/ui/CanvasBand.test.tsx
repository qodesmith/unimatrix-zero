import type {ReportProblem} from '@uz/contract/commands'
import type {Crash} from '@uz/contract/diagnostics'
import type {ProviderStatus} from '@uz/contract/providers'
import type {DiskSpace} from '@uz/contract/storage'

import {ConnectionsProvider} from '#modules/connections/main'
import {SettingsProvider, useSettingsSheet} from '#modules/settings/main'
import {
  fakeBridge,
  providerStatus,
  startingState,
} from '#modules/test-main/main'
import {goOffline, goOnline} from '#modules/test-online/main'
import {LiveReplies} from '#modules/turns/main'
import {UpdatesProvider} from '#modules/updates/main'
import {Button} from '#shadcn/ui/button'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {GIB} from '@uz/contract/sizes'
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
  return providerStatus('claude', {
    status,
    account: signedInAs,
    signedOutBy: status === 'signed-out' ? 'expiry' : null,
  })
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
  const main = fakeBridge({
    greeting: () =>
      startingState({
        providers: [
          claude,
          providerStatus('chatgpt', {status: 'not-connected'}),
        ],
        disk,
        crash,
      }),
    answers: {
      'reports.preview': () => ({
        ok: true,
        value: {text: 'A report', reported: null},
      }),
      'reports.problems': () => ({ok: true, value: {problems}}),
      'reports.send': () => ({
        ok: true,
        value: {status: 'sent', issue: 57, link: null},
      }),
      'provider.connect': () => ({ok: true, value: {}}),
      'provider.download-again': () => ({ok: true, value: {}}),
      'sign-in.cancel': () => ({ok: true, value: {}}),
      'diagnostics.dismiss-crash': () => ({ok: true, value: {}}),
      'updates.download': () => ({ok: true, value: {}}),
      'updates.dismiss-failure': () => ({ok: true, value: {}}),
    },
  })

  globalThis.window.uz = main

  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsProvider>
        <ConnectionsProvider>
          <LiveReplies>
            <UpdatesProvider>
              <BandsProvider>
                <CanvasBand />
                <SettingsSheetOpen />
              </BandsProvider>
            </UpdatesProvider>
          </LiveReplies>
        </ConnectionsProvider>
      </SettingsProvider>
    </QueryClientProvider>
  )

  return {sent: main.sent, tell: main.publish}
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
    {process: 'main', reported: null, fixedIn: null}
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
    {process: 'renderer', reported: null, fixedIn: null},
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

it('keeps a Report’s dialog open once sending it marks the crash reported', async () => {
  const main = await renderBand(
    claudeStatus('ready'),
    {level: 'ok'},
    {process: 'renderer', reported: null, fixedIn: null},
    [crashOf('renderer', 'fp-00000002', 3)]
  )

  await page.getByRole('button', {name: 'Report a problem…'}).click()
  const dialog = page.getByRole('dialog', {name: 'Report a problem'})
  await dialog.getByRole('button', {name: 'Send', exact: true}).click()
  main.tell({
    type: 'CRASH_CHANGED',
    crash: {process: 'renderer', reported: 57, fixedIn: null},
  })

  await expect
    .element(
      page.getByText('Your Trees are safe. You’ve reported this before (#57).')
    )
    .toBeInTheDocument()
  await expect.element(dialog.getByText('Sent as #57.')).toBeVisible()
})

it('offers a failed update again, or dismisses it', async () => {
  const main = await renderBand(claudeStatus('ready'))
  main.tell({
    type: 'UPDATE_CHANGED',
    update: {
      status: 'failed',
      version: '1.9.0',
      failure: {reason: 'unverified'},
    },
  })

  await page.getByRole('button', {name: 'Try again'}).click()
  await page.getByRole('button', {name: 'Dismiss'}).click()

  expect(main.sent).toEqual([
    {type: 'updates.download'},
    {type: 'updates.dismiss-failure'},
  ])
})

it('offers the update on a crash a newer version fixes, and Settings → Updates & About until one is found', async () => {
  const main = await renderBand(
    claudeStatus('ready'),
    {level: 'ok'},
    {process: 'main', reported: null, fixedIn: '1.9.0'}
  )

  await page.getByRole('button', {name: 'See updates →'}).click()
  await expect
    .element(page.getByText('Settings open on Updates & About'))
    .toBeVisible()
  await page.getByRole('button', {name: 'Close'}).click()

  main.tell({
    type: 'UPDATE_CHANGED',
    update: {status: 'available', version: '1.9.0'},
  })

  await page.getByRole('button', {name: 'Download'}).click()
  expect(main.sent).toEqual([{type: 'updates.download'}])
})
