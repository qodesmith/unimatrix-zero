import type {Answers} from '#modules/test-main/main'
import type {AppEvent} from '@uz/contract/events'

import {SettingsProvider} from '#modules/settings/main'
import {fakeBridge, refusedWith, startingState} from '#modules/test-main/main'
import {LiveReplies} from '#modules/turns/main'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {
  UpdatePill,
  UpdatesProvider,
  UpdatesSection,
  VersionsSection,
  WhatsNewDialog,
} from '../main'

type Snapshot = Extract<AppEvent, {type: 'SNAPSHOT'}>

function done() {
  return {ok: true, value: {}} as const
}

async function renderUpdates(
  fields: Partial<Omit<Snapshot, 'type'>> = {},
  answers: Answers = {}
) {
  const main = fakeBridge({
    greeting: () => startingState(fields),
    answers: {
      'updates.check': () => ({ok: true, value: {outcome: 'latest'}}),
      'updates.download': done,
      'updates.restart': done,
      'updates.close-whats-new': done,
      ...answers,
    },
  })

  globalThis.window.uz = main

  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsProvider>
        <LiveReplies>
          <UpdatesProvider>
            <UpdatePill />
            <UpdatesSection />
            <VersionsSection />
            <WhatsNewDialog />
          </UpdatesProvider>
        </LiveReplies>
      </SettingsProvider>
    </QueryClientProvider>
  )

  return main
}

function pill() {
  return page.getByRole('region', {name: 'Update'})
}

it('takes the pill from Update available through Download to Restart to update', async () => {
  const main = await renderUpdates({
    update: {status: 'available', version: '1.9.0'},
  })

  await expect
    .element(pill().getByRole('status'))
    .toHaveTextContent('Update available')
  await expect
    .element(pill().getByRole('link', {name: 'What’s new'}))
    .toHaveAttribute(
      'href',
      'https://github.com/qodesmith/unimatrix-zero/releases/tag/v1.9.0'
    )
  await pill().getByRole('button', {name: 'Download'}).click()

  main.publish({
    type: 'UPDATE_CHANGED',
    update: {status: 'downloading', version: '1.9.0', percent: 40},
  })
  await expect.element(pill()).toHaveTextContent('Downloading… 40%')

  main.publish({
    type: 'UPDATE_CHANGED',
    update: {status: 'ready', version: '1.9.0'},
  })
  await pill().getByRole('button', {name: 'Restart to update'}).click()

  expect(main.sent).toEqual([
    {type: 'updates.download'},
    {type: 'updates.restart'},
  ])
})

it('asks before a restart that would stop a Reply', async () => {
  const main = await renderUpdates({
    update: {status: 'ready', version: '1.9.0'},
    replies: [
      fromPartial({
        replyId: crypto.randomUUID(),
        treeId: crypto.randomUUID(),
        content: [],
        subagents: [],
      }),
    ],
  })

  await pill().getByRole('button', {name: 'Restart to update'}).click()

  await expect
    .element(page.getByRole('alertdialog'))
    .toHaveAccessibleDescription(
      'Restarting cuts it off. You keep the text so far, but the AI won’t remember writing it.'
    )
  expect(main.sent).toEqual([])

  await page.getByRole('button', {name: 'Restart', exact: true}).click()
  expect(main.sent).toEqual([{type: 'updates.restart'}])
})

it('sends a user whose update couldn’t be verified to the download page', async () => {
  await renderUpdates({
    update: {
      status: 'failed',
      version: '1.9.0',
      failure: {reason: 'unverified'},
    },
  })

  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(
      'This update couldn’t be verified. Reinstall from unimatrixzero.dev.'
    )
  await expect
    .element(page.getByRole('link', {name: 'unimatrixzero.dev'}))
    .toHaveAttribute('href', 'https://unimatrixzero.dev')
  await expect
    .element(page.getByRole('button', {name: 'Try again'}))
    .toBeVisible()
})

it('answers Check now, with main’s words when it can’t check', async () => {
  const answers = [
    {ok: true, value: {outcome: 'latest'}} as const,
    {ok: true, value: {outcome: 'needs-reinstall'}} as const,
    {ok: true, value: {outcome: 'failed-here'}} as const,
    refusedWith('Couldn’t check for updates.'),
  ]

  await renderUpdates(
    {},
    {'updates.check': () => answers.shift() ?? refusedWith('No more answers.')}
  )

  const checkNow = page.getByRole('button', {name: 'Check now'})
  await checkNow.click()
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent('You have the latest version.')

  await checkNow.click()
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(
      'A newer version is out, but this copy of the app can’t update to it. Get it from unimatrixzero.dev.'
    )

  await checkNow.click()
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(
      'The newest version didn’t start on this computer. The version you have still works, and the next update will replace it.'
    )

  await checkNow.click()
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Couldn’t check for updates.')
})

it('shows the version with its shell, and each program’s', async () => {
  await renderUpdates({
    app: {
      version: '1.8.2',
      shell: 3,
      programs: {claude: '2.1.307', codex: '0.163.0', git: '2.55.0'},
    },
  })

  await expect
    .element(page.getByRole('group', {name: 'Versions'}))
    .toHaveTextContent(
      'VersionsUnimatrix Zero1.8.2 (shell 3)Claude Code2.1.307Codex0.163.0Git2.55.0'
    )
})

it('says which of your Reports a new version fixed, until closed', async () => {
  const main = await renderUpdates({
    whatsNew: {version: '1.9.0', fixedReports: [57]},
  })

  const dialog = page.getByRole('dialog', {
    name: 'Unimatrix Zero is now version 1.9.0',
  })

  await expect
    .element(dialog.getByRole('listitem'))
    .toHaveTextContent('Your report #57 was fixed.')
  await dialog.getByRole('button', {name: 'Done'}).click()

  await expect.element(dialog).not.toBeInTheDocument()
  expect(main.sent).toEqual([{type: 'updates.close-whats-new'}])
})
