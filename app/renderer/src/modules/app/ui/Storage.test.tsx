/// <reference types="@vitest/browser-playwright" />
import type {FakeMain} from '../fake-main'
import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {ReactNode} from 'react'

import {MIB} from '@uz/contract/sizes'
import {describe, expect, it} from 'vitest'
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

/** Main never answers `storage.figure`. */
function neverFigures(main: FakeMain) {
  globalThis.window.uz = {
    ...main,
    send: (async (command: Command) =>
      command.type === 'storage.figure'
        ? new Promise(() => {})
        : main.send(command)) as Bridge['send'],
  }
}

function sentOf<T extends Command['type']>(main: FakeMain, type: T) {
  return main.sent.filter(
    (command): command is Extract<Command, {type: T}> => command.type === type
  )
}

function sidebar() {
  return page.getByRole('complementary')
}

function deleteDialog() {
  return page.getByRole('alertdialog')
}

function settings() {
  return page.getByRole('dialog', {name: 'Settings'})
}

function sections() {
  return settings().getByRole('navigation', {name: 'Settings sections'})
}

function treesBySize() {
  return settings().getByRole('list', {name: 'Trees by size'})
}

function rowOf(name: string) {
  return treesBySize().getByRole('listitem', {name})
}

async function openTreeMenu(name: string) {
  await sidebar()
    .getByRole('button', {name: `Actions for ${name}`})
    .click()
}

async function openStorage(name: string) {
  await openTreeMenu(name)
  await page.getByRole('menuitem', {name: 'Storage…'}).click()
  await expect
    .element(settings().getByRole('heading', {name: 'Storage'}))
    .toBeVisible()
}

describe('the figure in a delete confirmation', () => {
  it('says what deleting one Tree frees, asking main only once the dialog opens', async () => {
    const tree = savedTree({title: 'Draft'})

    const main = fakeMain({
      trees: [tree],
      storage: {trees: {[tree.id]: {messages: MIB, providerSessions: 2 * MIB}}},
    })

    await renderApp(main)

    await openTreeMenu('Draft')
    await expect.element(page.getByRole('menu')).toBeVisible()
    expect(sentOf(main, 'storage.figure')).toEqual([])

    await page.getByRole('menuitem', {name: 'Delete…'}).click()

    await expect
      .element(deleteDialog().getByText('Deleting frees up to 3 MiB.'))
      .toBeVisible()
    expect(sentOf(main, 'storage.figure')).toEqual([
      {type: 'storage.figure', target: {kind: 'trees', treeIds: [tree.id]}},
    ])
  })

  it('says what deleting several selected Trees frees together', async () => {
    const apples = savedTree({
      title: 'Apples',
      lastActiveAt: '2026-10-19T12:00:00.000Z',
    })

    const bread = savedTree({
      title: 'Bread',
      lastActiveAt: '2026-10-19T11:00:00.000Z',
    })

    const main = fakeMain({
      trees: [apples, bread],
      storage: {
        trees: {[apples.id]: {messages: MIB}, [bread.id]: {messages: 4 * MIB}},
      },
    })

    await renderApp(main)

    await sidebar()
      .getByRole('button', {name: 'Apples'})
      .click({modifiers: ['ControlOrMeta']})
    await sidebar()
      .getByRole('button', {name: 'Bread'})
      .click({modifiers: ['ControlOrMeta']})
    await page
      .getByRole('toolbar', {name: 'Selected Trees'})
      .getByRole('button', {name: 'Delete…'})
      .click()

    await expect
      .element(deleteDialog().getByText('Deleting frees up to 5 MiB.'))
      .toBeVisible()
    expect(sentOf(main, 'storage.figure')).toEqual([
      {
        type: 'storage.figure',
        target: {kind: 'trees', treeIds: [apples.id, bread.id]},
      },
    ])
  })

  it('lets the Tree be deleted while main is still adding up what it frees', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Busy'})]})
    neverFigures(main)
    await render(<App />, {wrapper: FullHeight})

    await openTreeMenu('Busy')
    await page.getByRole('menuitem', {name: 'Delete…'}).click()
    await expect.element(deleteDialog()).toBeVisible()
    expect(
      deleteDialog()
        .getByText(/Deleting frees/u)
        .query()
    ).toBeNull()

    await deleteDialog().getByRole('button', {name: 'Delete'}).click()

    await expect
      .element(sidebar().getByRole('button', {name: 'Busy'}))
      .not.toBeInTheDocument()
    expect(sentOf(main, 'trees.delete')).toHaveLength(1)
  })
})

describe('Settings → Storage', () => {
  it('opens on Storage from a Tree’s ⋯ menu', async () => {
    await renderApp(fakeMain({trees: [savedTree({title: 'Draft'})]}))

    await openTreeMenu('Draft')
    await page.getByRole('menuitem', {name: 'Storage…'}).click()

    await expect
      .element(settings().getByRole('heading', {name: 'Storage'}))
      .toBeVisible()
    await expect
      .element(sections().getByRole('button', {name: 'Storage'}))
      .toHaveAttribute('aria-current', 'page')
  })

  it('shows the app’s total, the free space and every Tree largest first, naming an untitled one as the sidebar does', async () => {
    const small = savedTree({title: 'Small'})
    const big = savedTree({firstLine: 'Plan a week in Lisbon'})
    const middle = savedTree({title: 'Middle'})

    const main = fakeMain({
      trees: [small, big, middle],
      storage: {
        free: 50 * 1024 * MIB,
        trees: {
          [small.id]: {messages: MIB},
          [big.id]: {workingCopies: 9 * MIB},
          [middle.id]: {fileHistory: 4 * MIB},
        },
      },
    })

    await renderApp(main)
    await openStorage('Small')

    await expect
      .element(settings().getByText('Unimatrix Zero uses 15 MiB.'))
      .toBeVisible()
    await expect
      .element(settings().getByText('50 GiB free on this disk.'))
      .toBeVisible()
    expect(
      treesBySize()
        .getByRole('listitem')
        .elements()
        .map(item => item.getAttribute('aria-label'))
    ).toEqual(['Plan a week in Lisbon', 'Middle', 'Small'])
    await expect.element(rowOf('Middle').getByText('4 MiB')).toBeVisible()
  })

  it('shows each Tree’s seven categories only once Show breakdown is on', async () => {
    const tree = savedTree({title: 'Draft'})

    const main = fakeMain({
      trees: [tree],
      storage: {
        trees: {
          [tree.id]: {
            messages: 1 * MIB,
            providerSessions: 2 * MIB,
            attachments: 3 * MIB,
            extractions: 4 * MIB,
            fileHistory: 5 * MIB,
            largeFiles: 6 * MIB,
            workingCopies: 7 * MIB,
          },
        },
      },
    })

    await renderApp(main)
    await openStorage('Draft')
    const toggle = settings().getByRole('switch', {name: /Show breakdown/u})

    await expect.element(toggle).not.toBeChecked()
    expect(rowOf('Draft').getByRole('term').query()).toBeNull()

    await toggle.click()

    await expect.element(rowOf('Draft').getByRole('term').first()).toBeVisible()

    const shown = rowOf('Draft')
      .getByRole('term')
      .elements()
      .map(
        term => `${term.textContent} ${term.nextElementSibling?.textContent}`
      )

    expect(shown).toEqual([
      'Messages 1 MiB',
      'Provider sessions 2 MiB',
      'Attachments 3 MiB',
      'Extractions 4 MiB',
      'File history 5 MiB',
      'Large files 6 MiB',
      'Working copies 7 MiB',
    ])
  })

  it('deletes a Tree from its row after the dialog says what that frees, and drops the row', async () => {
    const kept = savedTree({title: 'Kept'})
    const gone = savedTree({title: 'Gone'})

    const main = fakeMain({
      trees: [kept, gone],
      storage: {trees: {[gone.id]: {messages: 2 * MIB}}},
    })

    await renderApp(main)
    await openStorage('Kept')

    await rowOf('Gone').getByRole('button', {name: 'Delete…'}).click()
    await expect
      .element(page.getByRole('alertdialog', {name: 'Delete Tree?'}))
      .toBeVisible()
    await expect
      .element(deleteDialog().getByText('Deleting frees up to 2 MiB.'))
      .toBeVisible()
    await deleteDialog().getByRole('button', {name: 'Delete'}).click()

    await expect.element(rowOf('Gone')).not.toBeInTheDocument()
    await expect.element(rowOf('Kept')).toBeVisible()
    expect(sentOf(main, 'trees.delete')).toEqual([
      {type: 'trees.delete', treeIds: [gone.id]},
    ])
  })

  it('reveals a Tree’s files on disk', async () => {
    const tree = savedTree({title: 'Draft'})
    const main = fakeMain({trees: [tree]})
    await renderApp(main)
    await openStorage('Draft')

    await rowOf('Draft')
      .getByRole('button', {
        name: 'Reveal in Finder',
      })
      .click()

    await expect
      .poll(() => sentOf(main, 'storage.reveal'))
      .toEqual([{type: 'storage.reveal', treeId: tree.id}])
  })

  it('says when there are no Trees', async () => {
    await renderApp(fakeMain())
    await sidebar().getByRole('button', {name: 'Settings'}).click()
    await sections().getByRole('button', {name: 'Storage'}).click()

    await expect
      .element(settings().getByText('Unimatrix Zero uses 1 MiB.'))
      .toBeVisible()
    await expect
      .element(
        settings().getByText(
          'No Trees yet. Each one you make shows here with its size.'
        )
      )
      .toBeVisible()
  })

  it('says while it adds up, says in plain words when main can’t, and tries again', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
    const held = Promise.withResolvers<void>()
    let refused = false
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) => {
        if (command.type !== 'storage.overview' || refused) {
          return main.send(command)
        }

        await held.promise
        refused = true

        return {
          ok: false,
          error: {code: 'handler-failed', message: 'The disk can’t be read.'},
        }
      }) as Bridge['send'],
    }
    await render(<App />, {wrapper: FullHeight})
    await openStorage('Draft')

    await expect
      .element(settings().getByRole('status'))
      .toHaveTextContent('Adding up what each Tree uses…')

    held.resolve()

    await expect
      .element(settings().getByRole('alert'))
      .toHaveTextContent(
        'Couldn’t add up what Unimatrix Zero uses. The disk can’t be read.'
      )
    await settings().getByRole('button', {name: 'Try again'}).click()

    await expect.element(rowOf('Draft')).toBeVisible()
  })
})
