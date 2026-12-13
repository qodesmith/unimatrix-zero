/// <reference types="@vitest/browser-playwright" />
import type {FakeMain} from '../fake-main'
import type {Command} from '@uz/contract/commands'
import type {ReactNode} from 'react'

import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain, savedTree} from '../fake-main'
import {App} from './App'

function FullHeight({children}: {children: ReactNode}) {
  return <div style={{height: '100vh'}}>{children}</div>
}

async function renderApp(main: FakeMain) {
  globalThis.window.uz = main

  return render(<App />, {wrapper: FullHeight})
}

function sentOf<T extends Command['type']>(main: FakeMain, type: T) {
  return main.sent.filter(
    (command): command is Extract<Command, {type: T}> => command.type === type
  )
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

  await expect.element(archiveDialog('Archive “Draft”')).not.toBeInTheDocument()
  expect(sentOf(main, 'archive.save')).toEqual([
    {type: 'archive.save', target: {kind: 'tree', treeId: draft.id}},
  ])
})

it('archives everything from Settings → Archive & restore, where Restore… waits for its own ticket', async () => {
  const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
  await renderApp(main)

  await page.getByRole('button', {name: 'Settings'}).click()
  await settings()
    .getByRole('navigation', {name: 'Settings sections'})
    .getByRole('button', {name: 'Archive & restore'})
    .click()

  await expect
    .element(settings().getByRole('button', {name: 'Restore…'}))
    .toBeDisabled()

  await settings().getByRole('button', {name: 'Archive everything…'}).click()
  await archiveDialog('Archive everything')
    .getByRole('button', {name: 'Save Archive…'})
    .click()

  await expect
    .element(archiveDialog('Archive everything'))
    .not.toBeInTheDocument()
  expect(sentOf(main, 'archive.save')).toEqual([
    {type: 'archive.save', target: {kind: 'everything'}},
  ])
})
