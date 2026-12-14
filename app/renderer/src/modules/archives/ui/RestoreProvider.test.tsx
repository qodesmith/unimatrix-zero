import type {RestorePreview} from '@uz/contract/archives'
import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

import {McpServersProvider} from '#modules/mcp-servers/main'
import {turnsKey} from '#modules/turns/main'
import {Toaster} from '#shadcn/ui/sonner'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {GIB, MIB} from '@uz/contract/sizes'
import {toast} from 'sonner'
import {afterEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {RestoreProvider} from './RestoreProvider'

const ARCHIVE_FILE = '00000000-0000-4000-8000-0000000000f1'
const OSLO = '00000000-0000-4000-8000-000000000001'
const LISBON = '00000000-0000-4000-8000-000000000002'
const ROME = '00000000-0000-4000-8000-000000000003'
const PARIS = '00000000-0000-4000-8000-000000000004'

const EVERYTHING: RestorePreview = {
  archiveId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Unimatrix Zero 2026-12-01.uzarchive',
  createdAt: '2026-12-01T12:00:00.000Z',
  added: [
    {treeId: OSLO, title: 'Oslo', turns: 12},
    {treeId: PARIS, title: null, turns: 1},
  ],
  different: [
    {
      treeId: LISBON,
      title: 'Lisbon',
      archivedOnly: 2,
      localOnly: 1,
      keepsLinkedFolder: true,
    },
    {
      treeId: ROME,
      title: 'Rome',
      archivedOnly: 0,
      localOnly: 3,
      keepsLinkedFolder: true,
    },
  ],
  same: [
    {treeId: '00000000-0000-4000-8000-000000000005', title: 'Kyoto', turns: 4},
  ],
  hasSettings: true,
  permissionMode: {here: 'full-access', archived: 'full-access'},
  archivedPermissions: [],
  ownModesHere: [],
  needed: 40 * MIB,
  free: 100 * GIB,
}

type Outcome<T extends Command['type']> =
  | CommandOutcome<T>
  | Promise<CommandOutcome<T>>

interface Answers {
  open?: Outcome<'archive.open'>
  restore?: Outcome<'archive.restore'>[]
}

function fakeMain({open, restore = []}: Answers) {
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()

  async function send(command: Command) {
    sent.push(command)

    if (command.type === 'archive.open') return open

    if (command.type === 'archive.restore') {
      return restore.shift() ?? {ok: true, value: {restored: 1}}
    }

    return {ok: false, error: {code: 'not-found', message: 'Gone'}}
  }

  const bridge: Bridge = {
    send: send as Bridge['send'],
    subscribe: listener => {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async () => ({ok: true, id: ARCHIVE_FILE}),
  }

  globalThis.window.uz = bridge

  return {
    sent,
    openedBySystem: () => {
      for (const listener of listeners) {
        listener({type: 'ARCHIVE_OPENED', fileId: ARCHIVE_FILE})
      }
    },
  }
}

async function renderRestore(answers: Answers) {
  const main = fakeMain(answers)
  const queryClient = new QueryClient()

  for (const treeId of [OSLO, LISBON, ROME]) {
    queryClient.setQueryData(turnsKey(treeId), {prompts: [], replies: []})
  }

  await render(
    <QueryClientProvider client={queryClient}>
      <McpServersProvider>
        <RestoreProvider>
          <Toaster />
        </RestoreProvider>
      </McpServersProvider>
    </QueryClientProvider>
  )

  main.openedBySystem()

  return {
    ...main,
    invalidated: () =>
      [OSLO, LISBON, ROME].filter(
        treeId => queryClient.getQueryState(turnsKey(treeId))?.isInvalidated
      ),
  }
}

afterEach(() => {
  toast.dismiss()
})

function dialog() {
  return page.getByRole('dialog', {name: `Restore “${EVERYTHING.name}”`})
}

function group(name: string) {
  return dialog().getByRole('region', {name})
}

function choice(tree: string, option: 'Keep mine' | 'Use archived') {
  return dialog()
    .getByRole('radiogroup', {name: tree})
    .getByRole('radio', {name: new RegExp(`^${option} `, 'u')})
}

function restoreButton() {
  return dialog().getByRole('button', {name: 'Restore', exact: true})
}

function restoresSent(main: {sent: Command[]}) {
  return main.sent.filter(command => command.type === 'archive.restore')
}

it('opens the Archive the system opened the app with, and shows what each group holds before writing anything', async () => {
  const main = await renderRestore({open: {ok: true, value: EVERYTHING}})

  await expect
    .element(dialog())
    .toHaveAccessibleDescription('Archived December 1, 2026')
  expect(main.sent).toEqual([{type: 'archive.open', fileId: ARCHIVE_FILE}])
  expect(
    group('Will be added')
      .getByRole('row')
      .all()
      .map(row =>
        row
          .getByRole('cell')
          .elements()
          .map(cell => cell.textContent)
      )
  ).toEqual([
    ['Oslo', '12 Turns'],
    ['Untitled Tree', '1 Turn'],
  ])
  expect(
    group('Different from yours')
      .getByRole('radio')
      .elements()
      .map(radio => [
        radio.closest('[role=radiogroup]')?.getAttribute('aria-label'),
        radio.getAttribute('aria-checked'),
        radio.closest('label')?.textContent,
      ])
  ).toEqual([
    ['Lisbon', 'true', 'Keep mineLeaves out 2 Turns only the Archive has.'],
    ['Lisbon', 'false', 'Use archivedDeletes 1 Turn only you have.'],
    ['Rome', 'true', 'Keep mineLeaves your Tree as it is.'],
    ['Rome', 'false', 'Use archivedDeletes 3 Turns only you have.'],
  ])
  await expect
    .element(group('Already here, skipped').getByRole('listitem'))
    .toHaveTextContent('Kyoto')
  await expect
    .element(
      dialog().getByRole('checkbox', {
        name: 'Also use the Settings from this archive',
      })
    )
    .not.toBeChecked()
  await expect
    .element(dialog().getByText('Needs 40 MiB of space; 100 GiB is free.'))
    .toBeVisible()
  expect(restoresSent(main)).toEqual([])
})

it('restores the added Trees with every differing one kept, closes, says how many, and refreshes the added Trees’ Turns', async () => {
  const main = await renderRestore({
    open: {ok: true, value: EVERYTHING},
    restore: [{ok: true, value: {restored: 2}}],
  })

  await restoreButton().click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(restoresSent(main)).toEqual([
    {
      type: 'archive.restore',
      archiveId: EVERYTHING.archiveId,
      useArchived: [],
      useSettings: false,
      keepOwnModes: [],
      keepGrants: [],
      switchToGlobal: [],
    },
  ])
  await expect.element(page.getByText('Restored 2 Trees.')).toBeVisible()
  expect(main.invalidated()).toEqual([OSLO])
})

it('asks before a Use archived that deletes Turns, summing them, and restores nothing on Cancel', async () => {
  const main = await renderRestore({open: {ok: true, value: EVERYTHING}})

  await choice('Lisbon', 'Use archived').click()
  await choice('Rome', 'Use archived').click()
  await restoreButton().click()

  const confirm = page.getByRole('alertdialog', {name: 'Delete 4 Turns?'})
  await expect
    .element(confirm)
    .toHaveAccessibleDescription('This can’t be undone.')

  await confirm.getByRole('button', {name: 'Cancel'}).click()

  await expect.element(confirm).not.toBeInTheDocument()
  await expect.element(choice('Rome', 'Use archived')).toBeChecked()
  expect(restoresSent(main)).toEqual([])
})

it('restores on Delete, reading Restoring… and staying open until main answers, then replaces the chosen Trees’ Turns', async () => {
  const {promise, resolve} =
    Promise.withResolvers<CommandOutcome<'archive.restore'>>()

  const main = await renderRestore({
    open: {ok: true, value: EVERYTHING},
    restore: [promise],
  })

  await choice('Rome', 'Use archived').click()
  await dialog()
    .getByRole('checkbox', {name: 'Also use the Settings from this archive'})
    .click()
  await restoreButton().click()
  await page
    .getByRole('alertdialog', {name: 'Delete 3 Turns?'})
    .getByRole('button', {name: 'Delete'})
    .click()

  await expect
    .element(dialog().getByRole('button', {name: 'Restoring…'}))
    .toBeDisabled()
  await userEvent.keyboard('{Escape}')
  await expect.element(dialog()).toBeVisible()

  resolve({ok: true, value: {restored: 3}})

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(restoresSent(main)).toEqual([
    {
      type: 'archive.restore',
      archiveId: EVERYTHING.archiveId,
      useArchived: [ROME],
      useSettings: true,
      keepOwnModes: [],
      keepGrants: [],
      switchToGlobal: [],
    },
  ])
  await expect
    .element(page.getByText('Restored 3 Trees and the Settings.'))
    .toBeVisible()
  expect(main.invalidated()).toEqual([OSLO, ROME])
})

it('shows main’s words when a restore fails, and restores on another try', async () => {
  const main = await renderRestore({
    open: {ok: true, value: EVERYTHING},
    restore: [
      {
        ok: false,
        error: {code: 'handler-failed', message: 'The disk is full.'},
      },
    ],
  })

  await restoreButton().click()

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('The disk is full.')

  await restoreButton().click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(restoresSent(main)).toHaveLength(2)
})

it('won’t restore an Archive that doesn’t fit, and says how much space it needs', async () => {
  await renderRestore({
    open: {ok: true, value: {...EVERYTHING, needed: 3 * GIB, free: 2 * GIB}},
  })

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent(
      'Restoring this Archive needs 4 GiB free, with 1 GiB to spare, and only 2 GiB is free. Free up space, then try again.'
    )
  await expect.element(restoreButton()).toBeDisabled()
})

it('won’t restore when everything is already here, says so, and offers no Settings an Archive of one Tree lacks', async () => {
  await renderRestore({
    open: {
      ok: true,
      value: {...EVERYTHING, added: [], different: [], hasSettings: false},
    },
  })

  await expect
    .element(
      dialog().getByText(
        'Every Tree in this Archive is already here, so there’s nothing to restore.'
      )
    )
    .toBeVisible()
  await expect.element(restoreButton()).toBeDisabled()
  expect(dialog().getByRole('checkbox').query()).toBeNull()
})

it('shows main’s words when it can’t open the Archive, and offers no restore', async () => {
  const words =
    'This archive needs a newer version of the app. Update Unimatrix Zero, then restore it again.'

  await renderRestore({
    open: {ok: false, error: {code: 'handler-failed', message: words}},
  })

  const refused = page.getByRole('dialog', {name: 'Restore from an Archive'})
  await expect.element(refused.getByRole('alert')).toHaveTextContent(words)
  expect(refused.getByRole('button', {name: 'Restore'}).query()).toBeNull()
})

const KYOTO = '00000000-0000-4000-8000-000000000005'

/**
 * Oslo, added, on Full access of its own with a grant; Kyoto here on Full
 * access.
 */
function withModes(
  here: RestorePreview['permissionMode']['here'],
  archived: RestorePreview['permissionMode']['archived']
): RestorePreview {
  return {
    ...EVERYTHING,
    permissionMode: {here, archived},
    archivedPermissions: [
      {
        treeId: OSLO,
        title: 'Oslo',
        permissionMode: 'full-access',
        grants: [{kind: 'command', command: 'npm test'}],
      },
    ],
    ownModesHere: [
      {treeId: KYOTO, title: 'Kyoto', permissionMode: 'full-access'},
    ],
  }
}

function useSettingsBox() {
  return dialog().getByRole('checkbox', {
    name: 'Also use the Settings from this archive',
  })
}

it('lists a restored Tree’s wider own mode and its grants, each unticked, and compares against the archive’s mode once its Settings are ticked', async () => {
  const main = await renderRestore({
    open: {ok: true, value: withModes('supervised', 'full-access')},
  })

  const oslo = group('Permissions').getByRole('region', {name: 'Oslo'})

  await expect
    .element(oslo.getByText('Uses its own Permission mode: Full access'))
    .toBeVisible()
  await expect
    .element(oslo.getByRole('checkbox', {name: 'Keep it'}))
    .not.toBeChecked()
  await expect
    .element(oslo.getByRole('listitem'))
    .toHaveTextContent('Run npm test')
  await expect
    .element(oslo.getByRole('checkbox', {name: 'Keep them'}))
    .not.toBeChecked()
  await expect
    .element(useSettingsBox())
    .toHaveAccessibleDescription(
      'Sets the Permission mode to Full access (this computer: Supervised).'
    )

  await useSettingsBox().click()

  await expect
    .element(oslo.getByText('Uses its own Permission mode: Full access'))
    .not.toBeInTheDocument()

  await oslo.getByRole('checkbox', {name: 'Keep them'}).click()
  await restoreButton().click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(restoresSent(main)).toEqual([
    expect.objectContaining({
      useSettings: true,
      keepOwnModes: [],
      keepGrants: [OSLO],
      switchToGlobal: [],
    }),
  ])
})

it('keeps a restored Tree’s wider own mode when Keep it is ticked', async () => {
  const main = await renderRestore({
    open: {ok: true, value: withModes('supervised', null)},
  })

  await group('Permissions')
    .getByRole('region', {name: 'Oslo'})
    .getByRole('checkbox', {name: 'Keep it'})
    .click()
  await restoreButton().click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(restoresSent(main)).toEqual([
    expect.objectContaining({keepOwnModes: [OSLO], keepGrants: []}),
  ])
})

it('lists the Trees here the archive’s narrower mode would leave wider once its Settings are ticked, each ticked, and switches those left ticked', async () => {
  const main = await renderRestore({
    open: {ok: true, value: withModes('full-access', 'supervised')},
  })

  const switching = group('Switch these Trees to Supervised too?')

  await expect.element(switching).not.toBeInTheDocument()
  await expect.element(useSettingsBox()).not.toHaveAccessibleDescription()

  await useSettingsBox().click()

  await expect
    .element(switching.getByRole('checkbox', {name: 'Kyoto · Full access'}))
    .toBeChecked()

  await restoreButton().click()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(restoresSent(main)).toEqual([
    expect.objectContaining({useSettings: true, switchToGlobal: [KYOTO]}),
  ])
})
