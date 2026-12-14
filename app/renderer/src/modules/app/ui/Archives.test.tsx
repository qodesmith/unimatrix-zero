/// <reference types="@vitest/browser-playwright" />
import type {FakeMain} from '../fake-main'
import type {RestorePreview} from '@uz/contract/archives'
import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {ReactNode} from 'react'

import {GIB, MIB} from '@uz/contract/sizes'
import {toast} from 'sonner'
import {afterEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {PICKED_ARCHIVE} from '../fake-archives'
import {fakeMain, savedTree} from '../fake-main'
import {App} from './App'

function FullHeight({children}: {children: ReactNode}) {
  return <div style={{height: '100vh'}}>{children}</div>
}

async function renderApp(main: FakeMain, bridge: Bridge = main) {
  globalThis.window.uz = bridge

  return render(<App />, {wrapper: FullHeight})
}

function sentOf<T extends Command['type']>(main: FakeMain, type: T) {
  return main.sent.filter(
    (command): command is Extract<Command, {type: T}> => command.type === type
  )
}

const ARCHIVE_FILE = '00000000-0000-4000-8000-0000000000f1'

const LISBON: RestorePreview = {
  archiveId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Lisbon trip.uzarchive',
  createdAt: '2026-12-01T12:00:00.000Z',
  added: [
    {treeId: '00000000-0000-4000-8000-000000000001', title: 'Lisbon', turns: 6},
  ],
  different: [],
  same: [],
  hasSettings: false,
  permissionMode: {here: 'full-access', archived: null},
  archivedPermissions: [],
  ownModesHere: [],
  needed: 40 * MIB,
  free: 100 * GIB,
}

afterEach(() => {
  toast.dismiss()
})

function withDrops(main: FakeMain) {
  const registered: string[] = []

  const bridge: Bridge = {
    ...main,
    registerDroppedFile: async file => {
      registered.push(file.name)

      return {ok: true, id: ARCHIVE_FILE}
    },
  }

  return {bridge, registered}
}

function drag(type: 'dragover' | 'drop', target: Element, names: string[]) {
  const dataTransfer = new DataTransfer()

  for (const name of names) dataTransfer.items.add(new File(['x'], name))

  target.dispatchEvent(
    new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer})
  )
}

function dropOverlay() {
  return page.getByText('Drop to restore', {exact: true})
}

function restoreDialog() {
  return page.getByRole('dialog', {name: 'Restore “Lisbon trip.uzarchive”'})
}

function archiveDialog(name: string) {
  return page.getByRole('dialog', {name})
}

function settings() {
  return page.getByRole('dialog', {name: 'Settings'})
}

it('archives one Tree from its menu’s Archive…', async () => {
  const draft = savedTree({title: 'Draft'})
  const main = fakeMain({trees: [draft, savedTree({title: 'Other'})]})
  await renderApp(main)

  await page.getByRole('button', {name: 'Actions for Draft'}).click()
  await page.getByRole('menuitem', {name: 'Archive…'}).click()
  await archiveDialog('Archive “Draft”')
    .getByRole('button', {name: 'Save Archive…'})
    .click()

  await expect
    .poll(() => sentOf(main, 'archive.save'))
    .toEqual([{type: 'archive.save', target: {kind: 'tree', treeId: draft.id}}])
})

async function openArchiveSettings() {
  await page.getByRole('button', {name: 'Settings'}).click()
  await settings()
    .getByRole('navigation', {name: 'Settings sections'})
    .getByRole('button', {name: 'Archive & restore'})
    .click()
}

it('restores an Archive picked in Settings → Archive & restore, opening it as a drop does and showing its preview over Settings', async () => {
  const main = fakeMain({restore: {preview: LISBON}})
  await renderApp(main)
  await openArchiveSettings()

  await settings().getByRole('button', {name: 'Restore…'}).click()
  await restoreDialog()
    .getByRole('button', {name: 'Restore', exact: true})
    .click()

  await expect.element(restoreDialog()).not.toBeInTheDocument()
  expect(sentOf(main, 'archive.pick')).toEqual([{type: 'archive.pick'}])
  expect(sentOf(main, 'archive.open')).toEqual([
    {type: 'archive.open', fileId: PICKED_ARCHIVE},
  ])
  expect(sentOf(main, 'archive.restore')).toEqual([
    {
      type: 'archive.restore',
      archiveId: LISBON.archiveId,
      useArchived: [],
      useSettings: false,
      keepOwnModes: [],
      keepGrants: [],
      switchToGlobal: [],
    },
  ])
})

it('shows Drop to restore while files are dragged over the window, and opens a dropped Archive', async () => {
  const main = fakeMain({restore: {preview: LISBON}})
  const {bridge, registered} = withDrops(main)
  await renderApp(main, bridge)
  await expect
    .element(page.getByRole('button', {name: 'Settings'}))
    .toBeVisible()

  drag('dragover', document.body, ['Lisbon trip.uzarchive'])
  await expect.element(dropOverlay()).toBeVisible()

  drag('drop', document.body, ['Lisbon trip.uzarchive'])

  await expect.element(restoreDialog()).toBeVisible()
  await expect.element(dropOverlay()).not.toBeInTheDocument()
  expect(registered).toEqual(['Lisbon trip.uzarchive'])
  expect(sentOf(main, 'archive.open')).toEqual([
    {type: 'archive.open', fileId: ARCHIVE_FILE},
  ])
})

it('says only an Archive can be dropped on the window, and opens nothing', async () => {
  const main = fakeMain()
  const {bridge, registered} = withDrops(main)
  await renderApp(main, bridge)
  await expect
    .element(page.getByRole('button', {name: 'Settings'}))
    .toBeVisible()

  drag('drop', document.body, ['notes.txt'])

  await expect
    .element(
      page.getByText(
        'Only an Archive (a .uzarchive file) can be dropped here. To attach a file to a Prompt, drop it on the Input.'
      )
    )
    .toBeVisible()
  expect(registered).toEqual([])
  expect(sentOf(main, 'archive.open')).toEqual([])
})

it('leaves files dragged over the Input or the Theme group to them, with no Drop to restore', async () => {
  const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
  await renderApp(main, withDrops(main).bridge)
  await page.getByRole('button', {name: 'Draft', exact: true}).click()
  const input = page.getByRole('textbox', {name: 'Prompt'})
  await expect.element(input).toBeVisible()

  drag('dragover', document.body, ['Lisbon trip.uzarchive'])
  await expect.element(dropOverlay()).toBeVisible()
  drag('dragover', input.element(), ['Lisbon trip.uzarchive'])
  await expect.element(dropOverlay()).not.toBeInTheDocument()
  drag('drop', input.element(), ['Lisbon trip.uzarchive'])
  await expect.poll(() => sentOf(main, 'attachment.add')).toHaveLength(1)

  await page.getByRole('button', {name: 'Settings'}).click()
  const themes = settings().getByRole('radiogroup', {name: 'Theme'})
  drag('dragover', document.body, ['Lisbon trip.uzarchive'])
  await expect.element(dropOverlay()).toBeVisible()
  drag('dragover', themes.element(), ['Lisbon trip.uzarchive'])

  await expect.element(dropOverlay()).not.toBeInTheDocument()
  expect(sentOf(main, 'archive.open')).toEqual([])
})

it('archives everything from Settings → Archive & restore', async () => {
  const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
  await renderApp(main)
  await openArchiveSettings()

  await settings().getByRole('button', {name: 'Archive everything…'}).click()
  await archiveDialog('Archive everything')
    .getByRole('button', {name: 'Save Archive…'})
    .click()

  await expect
    .poll(() => sentOf(main, 'archive.save'))
    .toEqual([{type: 'archive.save', target: {kind: 'everything'}}])
})
