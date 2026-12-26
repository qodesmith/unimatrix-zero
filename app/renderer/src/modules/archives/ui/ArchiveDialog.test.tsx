import type {ArchiveOf} from '../use-archive'
import type {ArchiveContents} from '@uz/contract/archives'
import type {Bridge} from '@uz/contract/bridge'
import type {
  Command,
  CommandOutcome,
  ReportProblem,
} from '@uz/contract/commands'

import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {notEnoughSpace, OWN_FILES_UNREADABLE} from '@uz/contract/archives'
import {GIB, MIB} from '@uz/contract/sizes'
import {useState} from 'react'
import {beforeEach, expect, it, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {archiveLine, missingAttachmentsLine, partRows} from '../archive-words'
import {ArchiveDialog} from './ArchiveDialog'

const TREE = '00000000-0000-4000-8000-000000000000'

type Save = CommandOutcome<'archive.save'>

const LISBON: ArchiveContents = {
  name: 'Lisbon trip.uzarchive',
  trees: 1,
  parts: {
    turns: 2 * MIB,
    attachments: 0,
    treeFiles: 30 * MIB,
    providerSessions: 4 * MIB,
    appData: null,
  },
  total: 36 * MIB,
  needed: 46 * MIB,
  free: 200 * GIB,
  missingAttachments: 0,
}

const NOW = Date.parse('2026-11-01T12:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']})
  vi.setSystemTime(NOW)
})

const UNREADABLE: ReportProblem = {
  at: new Date(NOW - 2 * 60_000).toISOString(),
  process: 'main',
  provider: null,
  fatal: false,
  errorClass: 'OwnFilesUnreadable',
  code: 'own-files-unreadable',
  fingerprint: 'fp-0000f11e',
  reported: null,
}

function fakeMain(
  contents: CommandOutcome<'archive.contents'>,
  saves: (Save | Promise<Save>)[] = []
) {
  const sent: Command[] = []

  async function send(
    command: Command
  ): Promise<CommandOutcome<Command['type']>> {
    sent.push(command)

    if (command.type === 'archive.save') {
      return saves.shift() ?? {ok: true, value: {saved: true}}
    }

    if (command.type === 'archive.contents') return contents

    if (command.type === 'reports.problems') {
      return {ok: true, value: {problems: [UNREADABLE]}}
    }

    return {ok: false, error: {code: 'not-found', message: 'Gone'}}
  }

  const bridge: Bridge = {
    send: send as Bridge['send'],
    subscribe: () => () => undefined,
    registerDroppedFile: async () => ({
      ok: false,
      error: {code: 'no-path', message: 'No file'},
    }),
  }

  globalThis.window.uz = bridge

  return {
    ofType: <T extends Command['type']>(type: T) =>
      sent.filter(
        (command): command is Extract<Command, {type: T}> =>
          command.type === type
      ),
  }
}

function Opened({of, changes}: {of: ArchiveOf; changes: boolean[]}) {
  const [open, setOpen] = useState(true)

  return (
    <ArchiveDialog
      open={open}
      onOpenChange={next => {
        changes.push(next)
        setOpen(next)
      }}
      of={of}
    />
  )
}

async function renderDialog(of: ArchiveOf) {
  const changes: boolean[] = []

  await render(
    <QueryClientProvider client={new QueryClient()}>
      <Opened of={of} changes={changes} />
    </QueryClientProvider>
  )

  return changes
}

function dialog() {
  return page.getByRole('dialog')
}

function rows() {
  return dialog()
    .getByRole('row')
    .all()
    .map(row =>
      row
        .getByRole('cell')
        .elements()
        .map(cell => cell.textContent)
    )
}

const NO_ROOM = `Not enough space there: ${notEnoughSpace(LISBON.needed, 500 * MIB)}`

const LISBON_TREE: ArchiveOf = {
  kind: 'tree',
  treeId: TREE,
  treeName: 'Lisbon trip',
}

it('lists what one Tree’s Archive holds, with sizes and a total, and asks main for that Tree’s contents', async () => {
  const main = fakeMain({ok: true, value: LISBON})
  await renderDialog(LISBON_TREE)

  await expect
    .element(dialog().getByRole('heading'))
    .toHaveTextContent('Archive “Lisbon trip”')
  await expect
    .poll(rows)
    .toEqual([...partRows(LISBON_TREE, LISBON.parts), ['About', '36 MiB']])
  expect(main.ofType('archive.contents')).toEqual([
    {type: 'archive.contents', target: {kind: 'tree', treeId: TREE}},
  ])
})

it('archives everything, says how many attachments are missing, and when it doesn’t fit, says how much space it needs and offers another drive', async () => {
  const main = fakeMain({
    ok: true,
    value: {
      name: 'Unimatrix Zero 2026-12-13.uzarchive',
      trees: 3,
      parts: {
        turns: 5 * MIB,
        attachments: 12 * MIB,
        treeFiles: 300 * MIB,
        providerSessions: 20 * MIB,
        appData: 40 * 1024,
      },
      total: 337 * MIB + 40 * 1024,
      needed: 637 * MIB + 40 * 1024,
      free: 1.5 * GIB,
      missingAttachments: 2,
    },
  })

  await renderDialog({kind: 'everything'})

  await expect
    .element(dialog().getByRole('heading'))
    .toHaveTextContent('Archive everything')
  await expect
    .element(dialog())
    .toHaveAccessibleDescription(archiveLine({kind: 'everything'}, 3))
  await expect
    .element(dialog().getByText(missingAttachmentsLine(2) ?? ''))
    .toBeVisible()
  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent(
      'Not enough space: saving the Archive needs 1.6 GiB free, with 1 GiB to spare, and only 1.5 GiB is free. Save it to another drive, or free up space.'
    )
  expect(
    dialog().getByRole('button', {name: 'Save Archive…'}).query()
  ).toBeNull()

  await dialog().getByRole('button', {name: 'Save to another drive…'}).click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(main.ofType('archive.contents')).toEqual([
    {type: 'archive.contents', target: {kind: 'everything'}},
  ])
  expect(main.ofType('archive.save')).toEqual([
    {type: 'archive.save', target: {kind: 'everything'}},
  ])
})

it('saves the Tree’s Archive, reading Saving… and staying open until main answers, then closes', async () => {
  const {promise, resolve} = Promise.withResolvers<Save>()
  const main = fakeMain({ok: true, value: LISBON}, [promise])
  const changes = await renderDialog(LISBON_TREE)
  await expect
    .element(dialog().getByText('Lisbon trip.uzarchive'))
    .toBeVisible()
  expect(dialog().getByRole('alert').query()).toBeNull()

  await dialog().getByRole('button', {name: 'Save Archive…'}).click()

  const saving = dialog().getByRole('button', {name: 'Saving…'})
  await expect.element(saving).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  expect(changes).toEqual([])

  resolve({ok: true, value: {saved: true}})

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(changes).toEqual([false])
  expect(main.ofType('archive.save')).toEqual([
    {type: 'archive.save', target: {kind: 'tree', treeId: TREE}},
  ])
})

it('stays open when the user cancels the picker, shows main’s words when a save fails, and saves on another try', async () => {
  const main = fakeMain({ok: true, value: LISBON}, [
    {ok: true, value: {saved: false}},
    {ok: false, error: {code: 'handler-failed', message: NO_ROOM}},
    {ok: true, value: {saved: true}},
  ])

  await renderDialog(LISBON_TREE)

  const save = dialog().getByRole('button', {name: 'Save Archive…'})

  await save.click()
  await expect.element(save).toBeEnabled()
  await expect.element(dialog()).toBeVisible()

  await save.click()
  await expect.element(dialog().getByRole('alert')).toHaveTextContent(NO_ROOM)

  await save.click()
  await expect.element(dialog()).not.toBeInTheDocument()
  expect(main.ofType('archive.save')).toHaveLength(3)
})

it('shows main’s words when it can’t add up what the Archive holds, and offers no save', async () => {
  fakeMain({
    ok: false,
    error: {code: 'not-found', message: 'That Tree is gone.'},
  })
  await renderDialog(LISBON_TREE)

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('That Tree is gone.')
  expect(dialog().getByRole('button', {name: /Save/u}).query()).toBeNull()
  expect(
    dialog().getByRole('button', {name: 'Report a problem…'}).query()
  ).toBeNull()
})

it('offers to report a save that can’t read the app’s own files, opening on that problem', async () => {
  fakeMain({ok: true, value: LISBON}, [
    {ok: false, error: {code: 'handler-failed', message: OWN_FILES_UNREADABLE}},
  ])
  await renderDialog(LISBON_TREE)

  await dialog().getByRole('button', {name: 'Save Archive…'}).click()
  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent(OWN_FILES_UNREADABLE)

  await dialog().getByRole('button', {name: 'Report a problem…'}).click()
  await expect
    .element(
      page
        .getByRole('dialog', {name: 'Report a problem'})
        .getByRole('combobox', {name: 'What went wrong?'})
        .getByText(
          'Unimatrix Zero couldn’t read its own files · 2 minutes ago',
          {
            exact: true,
          }
        )
    )
    .toBeVisible()
})

it('offers to report an Archive it can’t add up because it can’t read the app’s own files', async () => {
  fakeMain({
    ok: false,
    error: {code: 'handler-failed', message: OWN_FILES_UNREADABLE},
  })
  await renderDialog(LISBON_TREE)

  await expect
    .element(dialog().getByRole('button', {name: 'Report a problem…'}))
    .toBeVisible()
})
