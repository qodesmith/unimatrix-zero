/// <reference types="@vitest/browser-playwright" />
import type {FakeMain, FakeSnapshot} from '../fake-main'
import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {Tree} from '@uz/contract/trees'
import type {ChangedFile, Prompt, Reply} from '@uz/contract/turns'
import type {ReactNode} from 'react'

import {SYSTEM_PROMPT_MAX_LENGTH} from '@uz/contract/system-prompts'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import {render} from 'vitest-browser-react'
import {cdp, page, userEvent} from 'vitest/browser'

import {fakeMain, receivedAt, savedTree, treeFile} from '../fake-main'
import {App} from './App'

const MINUTE = 60_000

const NOW = Date.parse('2026-11-01T12:00:00.000Z')

function minutesAgo(minutes: number) {
  return new Date(NOW - minutes * MINUTE).toISOString()
}

afterEach(() => {
  vi.useRealTimers()
})

function FullHeight({children}: {children: ReactNode}) {
  return <div style={{height: '100vh'}}>{children}</div>
}

async function renderApp(main: FakeMain) {
  globalThis.window.uz = main

  return render(<App />, {wrapper: FullHeight})
}

function sidebar() {
  return page.getByRole('complementary')
}

function treeRow(name: string) {
  return sidebar().getByRole('button', {name})
}

function sentOf(main: FakeMain, type: string) {
  return main.sent.filter(command => command.type === type)
}

describe('a Tree’s row', () => {
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['Date']})
    vi.setSystemTime(NOW)
  })

  it('shows a Reply streaming in a Tree that isn’t open, until it finishes', async () => {
    const writing = savedTree({title: 'Writing', lastActiveAt: minutesAgo(0)})
    const quiet = savedTree({title: 'Quiet', lastActiveAt: minutesAgo(0)})
    const main = fakeMain({trees: [writing, quiet]})
    await renderApp(main)
    await expect.element(treeRow('Writing')).toHaveAccessibleDescription('now')

    const ids = {treeId: writing.id, replyId: crypto.randomUUID()}
    main.publish({...ids, type: 'TEXT_DELTA', delta: 'Hi'})

    await expect
      .element(treeRow('Writing'))
      .toHaveAccessibleDescription('now Writing a Reply')
    await expect.element(treeRow('Quiet')).toHaveAccessibleDescription('now')

    main.publish({...ids, type: 'RUN_FINISHED', status: 'complete'})
    await expect.element(treeRow('Writing')).toHaveAccessibleDescription('now')
  })

  it('marks a failure the user hasn’t seen, until they open its Tree', async () => {
    const failed = savedTree({
      title: 'Failed',
      lastActiveAt: minutesAgo(0),
      unseenFailure: true,
    })

    const main = fakeMain({trees: [failed]})
    await renderApp(main)
    await expect
      .element(treeRow('Failed'))
      .toHaveAccessibleDescription('now A Reply failed')

    await treeRow('Failed').click()

    await expect.element(treeRow('Failed')).toHaveAccessibleDescription('now')
  })

  it('sees a failure in the open Tree as soon as it comes', async () => {
    const tree = savedTree({title: 'Open', lastActiveAt: minutesAgo(0)})
    const main = fakeMain({trees: [tree]})
    await renderApp(main)
    await treeRow('Open').click()
    await expect
      .element(page.getByRole('heading', {name: 'Open'}))
      .toBeVisible()
    expect(sentOf(main, 'tree.open')).toHaveLength(1)

    const failed = {...tree, unseenFailure: true}
    main.trees[0] = failed
    main.publish({type: 'TREE_CHANGED', tree: failed})

    await expect.poll(() => sentOf(main, 'tree.open')).toHaveLength(2)
    await expect.element(treeRow('Open')).toHaveAccessibleDescription('now')
  })
})

describe('renaming a Tree', () => {
  it('starts an untitled Tree from its first line, which Enter leaves untitled', async () => {
    const main = fakeMain({
      trees: [savedTree({firstLine: 'Plan a week in Lisbon'})],
    })

    await renderApp(main)

    await treeRow('Plan a week in Lisbon').click()
    await userEvent.keyboard('{F2}')
    await expect
      .element(page.getByRole('textbox', {name: 'Tree name'}))
      .toHaveValue('Plan a week in Lisbon')
    await userEvent.keyboard('{Enter}')

    await expect.element(treeRow('Plan a week in Lisbon')).toBeVisible()
    expect(sentOf(main, 'tree.rename')).toEqual([])
  })

  it('renames it by double-clicking it', async () => {
    await renderApp(fakeMain({trees: [savedTree({title: 'Draft'})]}))

    await treeRow('Draft').dblClick()
    await page.getByRole('textbox', {name: 'Tree name'}).fill('Trip planning')
    await userEvent.keyboard('{Enter}')

    await expect.element(treeRow('Trip planning')).toBeVisible()
  })

  it('leaves the name alone when renaming is abandoned', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
    await renderApp(main)

    await treeRow('Draft').click()
    await userEvent.keyboard('{F2}')
    await page.getByRole('textbox', {name: 'Tree name'}).fill('Nope')
    await userEvent.keyboard('{Escape}')

    await expect.element(treeRow('Draft')).toBeVisible()
    expect(sentOf(main, 'tree.rename')).toEqual([])
  })

  it('renames it from its ⋯ menu, which holds Rename, Tree panel, Work in a folder…, Move the Tree’s files to a folder…, Move to Collection…, Storage…, Summarize this Tree…, Export Tree…, Archive… and Delete…', async () => {
    await renderApp(
      fakeMain({
        trees: [savedTree({title: 'Draft'}), savedTree({title: 'Other'})],
      })
    )
    await sidebar().getByRole('button', {name: 'Actions for Other'}).click()
    await expect.element(page.getByRole('menu')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument()

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    const menu = page.getByRole('menu')
    await expect.element(menu).toBeVisible()
    expect(
      menu
        .getByRole('menuitem')
        .elements()
        .map(item => item.textContent)
    ).toEqual([
      'Rename',
      'Tree panel',
      'Work in a folder…',
      'Move the Tree’s files to a folder…',
      'Move to Collection…',
      'Storage…',
      'Summarize this Tree…',
      'Export Tree…',
      'Archive…',
      'Delete…',
    ])

    await menu.getByRole('menuitem', {name: 'Rename'}).click()
    await expect.element(menu).not.toBeInTheDocument()

    const input = page.getByRole('textbox', {name: 'Tree name'})
    await expect.element(input).toHaveFocus()
    await userEvent.keyboard('Trip planning{Enter}')

    await expect.element(treeRow('Trip planning')).toBeVisible()
  })
})

function collectionHeader(name: string) {
  return sidebar().getByRole('button', {name, expanded: true})
}

function looseTrees() {
  return page.getByRole('list', {name: 'Trees not in a Collection'})
}

function treeNames(list: ReturnType<typeof looseTrees>) {
  return list
    .getByRole('button')
    .elements()
    .flatMap(button => (button.textContent ? [button.textContent] : []))
}

function selectionBar() {
  return page.getByRole('toolbar', {name: 'Selected Trees'})
}

const recipes = {
  id: crypto.randomUUID(),
  name: 'Recipes',
  createdAt: receivedAt,
}

describe('Collections', () => {
  it('makes one named New Collection, ready to rename', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Bread'})]})
    await renderApp(main)

    await sidebar().getByRole('button', {name: 'New Collection'}).click()
    const input = page.getByRole('textbox', {name: 'Collection name'})
    await expect.element(input).toHaveFocus()
    await expect.element(input).toHaveValue('New Collection')
    await userEvent.keyboard('Recipes{Enter}')

    await expect.element(collectionHeader('Recipes')).toBeVisible()
    expect(sentOf(main, 'collection.create')).toEqual([
      {type: 'collection.create', name: 'New Collection'},
    ])
    expect(sentOf(main, 'collection.rename')).toEqual([
      {
        type: 'collection.rename',
        collectionId: main.collections[0]?.id,
        name: 'Recipes',
      },
    ])
  })

  it('moves a Tree in from its ⋯ menu, and back to the top level', async () => {
    const bread = savedTree({title: 'Bread'})
    const main = fakeMain({trees: [bread], collections: [recipes]})
    await renderApp(main)

    await sidebar().getByRole('button', {name: 'Actions for Bread'}).click()
    await page.getByRole('menuitem', {name: 'Move to Collection…'}).click()
    await page.getByRole('menuitem', {name: 'Recipes'}).click()

    await expect
      .element(looseTrees().getByRole('button', {name: 'Bread', exact: true}))
      .not.toBeInTheDocument()
    await expect.element(treeRow('Bread')).toBeVisible()
    expect(sentOf(main, 'trees.move-to-collection')).toEqual([
      {
        type: 'trees.move-to-collection',
        treeIds: [bread.id],
        collectionId: recipes.id,
      },
    ])

    await sidebar().getByRole('button', {name: 'Actions for Bread'}).click()
    await page.getByRole('menuitem', {name: 'Move to Collection…'}).click()
    await expect
      .element(page.getByRole('menuitem', {name: 'Recipes'}))
      .toBeDisabled()
    await page.getByRole('menuitem', {name: 'Not in a Collection'}).click()

    await expect
      .element(looseTrees().getByRole('button', {name: 'Bread', exact: true}))
      .toBeVisible()
  })

  it('takes a Tree dragged onto it', async () => {
    const bread = savedTree({title: 'Bread'})
    const main = fakeMain({trees: [bread], collections: [recipes]})
    await renderApp(main)

    await userEvent.dragAndDrop(treeRow('Bread'), collectionHeader('Recipes'))

    await expect
      .poll(() => sentOf(main, 'trees.move-to-collection'))
      .toEqual([
        {
          type: 'trees.move-to-collection',
          treeIds: [bread.id],
          collectionId: recipes.id,
        },
      ])
    await expect
      .element(looseTrees().getByRole('button', {name: 'Bread', exact: true}))
      .not.toBeInTheDocument()
  })

  it('hides its Trees when collapsed', async () => {
    await renderApp(
      fakeMain({
        trees: [savedTree({title: 'Bread', collectionId: recipes.id})],
        collections: [recipes],
      })
    )
    await expect.element(treeRow('Bread')).toBeVisible()

    await collectionHeader('Recipes').click()

    await expect
      .element(
        sidebar().getByRole('button', {name: 'Recipes', expanded: false})
      )
      .toBeVisible()
    await expect.element(treeRow('Bread')).not.toBeInTheDocument()
  })

  it('renames it from its ⋯ menu', async () => {
    const main = fakeMain({collections: [recipes]})
    await renderApp(main)

    await sidebar()
      .getByRole('button', {name: 'Actions for the Recipes Collection'})
      .click()
    await page.getByRole('menuitem', {name: 'Rename Collection'}).click()
    await expect
      .element(page.getByRole('textbox', {name: 'Collection name'}))
      .toHaveFocus()
    await userEvent.keyboard('Baking{Enter}')

    await expect.element(collectionHeader('Baking')).toBeVisible()
  })

  it('deletes it from its ⋯ menu, its Trees going back to the top level', async () => {
    const bread = savedTree({title: 'Bread', collectionId: recipes.id})
    const main = fakeMain({trees: [bread], collections: [recipes]})
    await renderApp(main)

    await sidebar()
      .getByRole('button', {name: 'Actions for the Recipes Collection'})
      .click()
    await page.getByRole('menuitem', {name: 'Delete Collection'}).click()

    await expect.element(collectionHeader('Recipes')).not.toBeInTheDocument()
    await expect
      .element(looseTrees().getByRole('button', {name: 'Bread', exact: true}))
      .toBeVisible()
    expect(sentOf(main, 'collection.delete')).toEqual([
      {type: 'collection.delete', collectionId: recipes.id},
    ])
  })
})

describe('sorting Trees', () => {
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['Date']})
    vi.setSystemTime(NOW)
  })

  it('sorts by the choice in the sort menu, showing the time it sorts by, and saves the choice', async () => {
    const main = fakeMain({
      trees: [
        savedTree({
          title: 'Bread',
          createdAt: minutesAgo(30),
          lastActiveAt: minutesAgo(1),
        }),
        savedTree({
          title: 'Apples',
          createdAt: minutesAgo(10),
          lastActiveAt: minutesAgo(5),
        }),
      ],
    })

    await renderApp(main)
    await expect.element(treeRow('Bread')).toHaveAccessibleDescription('1m')
    expect(treeNames(looseTrees())).toEqual(['Bread', 'Apples'])

    await sidebar().getByRole('button', {name: 'Sort Trees'}).click()
    await page.getByRole('menuitemradio', {name: 'Date created'}).click()

    await expect.element(treeRow('Bread')).toHaveAccessibleDescription('30m')
    expect(treeNames(looseTrees())).toEqual(['Apples', 'Bread'])
    expect(layoutUpdates(main)).toEqual([
      {type: 'layout.update', changes: {treeSort: 'created'}},
    ])
  })

  it('opens sorted as it was saved', async () => {
    await renderApp(
      fakeMain({
        trees: [savedTree({title: 'Bread'}), savedTree({title: 'Apples'})],
        layout: {treeSort: 'name'},
      })
    )

    await expect.element(treeRow('Apples')).toBeVisible()
    expect(treeNames(looseTrees())).toEqual(['Apples', 'Bread'])
  })
})

describe('several Trees at once', () => {
  it('⌘-click selects the open Tree and another, and moves both', async () => {
    const trees = ['Apples', 'Bread', 'Cherries'].map((title, index) =>
      savedTree({title, lastActiveAt: minutesAgo(index)})
    )

    const main = fakeMain({trees, collections: [recipes]})
    await renderApp(main)
    await treeRow('Apples').click()

    await treeRow('Cherries').click({modifiers: ['ControlOrMeta']})
    await expect.element(selectionBar().getByText('2 selected')).toBeVisible()
    await expect
      .element(page.getByRole('heading', {name: 'Apples'}))
      .toBeVisible()

    await selectionBar().getByRole('button', {name: 'Move to…'}).click()
    await page.getByRole('menuitem', {name: 'Recipes'}).click()

    await expect.element(selectionBar()).not.toBeInTheDocument()
    const moves = sentOf(main, 'trees.move-to-collection')
    expect(moves).toEqual([
      {
        type: 'trees.move-to-collection',
        treeIds: expect.arrayContaining([trees[0]?.id, trees[2]?.id]),
        collectionId: recipes.id,
      },
    ])
    expect(treeNames(looseTrees())).toEqual(['Bread'])
  })

  it('Shift-click selects a run of Trees, and deletes them once confirmed', async () => {
    const trees = ['Apples', 'Bread', 'Cherries', 'Dates'].map((title, index) =>
      savedTree({
        title,
        lastActiveAt: minutesAgo(index),
        linkedFolder:
          title === 'Cherries'
            ? {path: FOLDER, replyId: 'reply-1', sync: false, syncFailure: null}
            : null,
      })
    )

    const main = fakeMain({trees})
    await renderApp(main)
    await expect.element(treeRow('Apples')).toBeVisible()

    await treeRow('Bread').click({modifiers: ['ControlOrMeta']})
    await treeRow('Dates').click({modifiers: ['Shift']})
    await expect.element(selectionBar().getByText('3 selected')).toBeVisible()

    await selectionBar().getByRole('button', {name: 'Delete…'}).click()
    await expect
      .element(page.getByRole('alertdialog', {name: 'Delete 3 Trees?'}))
      .toHaveAccessibleDescription(
        'These 3 Trees will be permanently deleted. This can’t be undone. Linked folders stay where they are, untouched.'
      )
    await deleteDialog().getByRole('button', {name: 'Delete'}).click()

    await expect.element(treeRow('Dates')).not.toBeInTheDocument()
    expect(treeNames(looseTrees())).toEqual(['Apples'])
    expect(sentOf(main, 'trees.delete')).toEqual([
      {
        type: 'trees.delete',
        treeIds: [trees[1]?.id, trees[2]?.id, trees[3]?.id],
      },
    ])
  })

  it('drags every selected Tree onto a Collection', async () => {
    const trees = ['Apples', 'Bread', 'Cherries'].map((title, index) =>
      savedTree({title, lastActiveAt: minutesAgo(index)})
    )

    const main = fakeMain({trees, collections: [recipes]})
    await renderApp(main)

    await treeRow('Apples').click({modifiers: ['ControlOrMeta']})
    await treeRow('Cherries').click({modifiers: ['ControlOrMeta']})
    await userEvent.dragAndDrop(
      treeRow('Cherries'),
      collectionHeader('Recipes')
    )

    await expect
      .poll(() => sentOf(main, 'trees.move-to-collection'))
      .toEqual([
        {
          type: 'trees.move-to-collection',
          treeIds: [trees[0]?.id, trees[2]?.id],
          collectionId: recipes.id,
        },
      ])
  })

  it('clears the selection on Escape', async () => {
    await renderApp(
      fakeMain({
        trees: [savedTree({title: 'Apples'}), savedTree({title: 'Bread'})],
      })
    )

    await treeRow('Bread').click({modifiers: ['ControlOrMeta']})
    await expect
      .element(treeRow('Bread'))
      .toHaveAccessibleDescription(expect.stringContaining('Selected'))
    await userEvent.keyboard('{Escape}')

    await expect.element(selectionBar()).not.toBeInTheDocument()
    await expect
      .element(treeRow('Bread'))
      .not.toHaveAccessibleDescription(expect.stringContaining('Selected'))

    await treeRow('Bread').click({modifiers: ['ControlOrMeta']})
    await expect.element(selectionBar()).toBeVisible()
    sidebar().getByRole('button', {name: 'Actions for Bread'}).element().focus()
    await userEvent.keyboard('{Escape}')

    await expect.element(selectionBar()).not.toBeInTheDocument()
  })
})

const TRIP_PROMPT = 'Plan trips on a small budget.'

async function openTreePanel(name: string) {
  await sidebar()
    .getByRole('button', {name: `Actions for ${name}`})
    .click()
  await page.getByRole('menuitem', {name: 'Tree panel'}).click()

  const panel = page.getByRole('dialog', {name: 'Tree panel'})
  await expect.element(panel).toBeVisible()

  return panel
}

describe('a Tree’s panel', () => {
  it('opens from its ⋯ menu with its own System prompt, and saves an edit from its next Reply', async () => {
    const tree = savedTree({
      title: 'Trip',
      systemPrompt: {id: crypto.randomUUID(), text: TRIP_PROMPT},
    })

    const main = fakeMain({trees: [tree, savedTree({title: 'Other'})]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')
    const region = panel.getByRole('region', {name: 'System prompt'})
    const text = panel.getByRole('textbox', {name: 'System prompt'})
    const save = region.getByRole('button', {name: 'Save', exact: true})

    await expect.element(panel.getByText('Trip', {exact: true})).toBeVisible()
    await expect.element(text).toHaveValue(TRIP_PROMPT)
    await expect
      .element(region.getByText('Applies from this Tree’s next Reply.'))
      .toBeVisible()
    await expect.element(save).toBeDisabled()

    await text.fill('Plan trips by train.')
    await save.click()

    await expect.element(save).toBeDisabled()
    expect(sentOf(main, 'tree.set-system-prompt')).toEqual([
      {
        type: 'tree.set-system-prompt',
        treeId: tree.id,
        text: 'Plan trips by train.',
      },
    ])
  })

  it('saves the System prompt it shows to the library under a name asked for', async () => {
    const tree = savedTree({
      title: 'Trip',
      systemPrompt: {id: crypto.randomUUID(), text: TRIP_PROMPT},
    })

    const main = fakeMain({trees: [tree]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')
    await panel
      .getByRole('textbox', {name: 'System prompt'})
      .fill('Plan trips by train.')
    await panel.getByRole('button', {name: 'Save to library…'}).click()

    const naming = page.getByRole('dialog', {name: 'Save to library'})
    const save = naming.getByRole('button', {name: 'Save'})
    await expect.element(save).toBeDisabled()

    await naming.getByRole('textbox', {name: 'Name'}).fill('  Train trips ')
    await save.click()

    await expect.element(naming).not.toBeInTheDocument()
    await expect.element(panel).toBeVisible()
    expect(sentOf(main, 'system-prompt.create')).toEqual([
      {
        type: 'system-prompt.create',
        name: 'Train trips',
        text: 'Plan trips by train.',
      },
    ])
    expect(sentOf(main, 'tree.set-system-prompt')).toEqual([])
  })

  it('says how far a System prompt runs over the limit, and holds Save and Save to library… until it fits', async () => {
    const tree = savedTree({
      title: 'Trip',
      systemPrompt: {id: crypto.randomUUID(), text: TRIP_PROMPT},
    })

    await renderApp(fakeMain({trees: [tree]}))

    const panel = await openTreePanel('Trip')
    const region = panel.getByRole('region', {name: 'System prompt'})
    const text = panel.getByRole('textbox', {name: 'System prompt'})
    const save = region.getByRole('button', {name: 'Save', exact: true})
    const toLibrary = panel.getByRole('button', {name: 'Save to library…'})

    await text.fill('x'.repeat(SYSTEM_PROMPT_MAX_LENGTH + 1))

    await expect
      .element(panel.getByRole('status').getByText(/This one is 1 over\./))
      .toBeVisible()
    await expect.element(save).toBeDisabled()
    await expect.element(toLibrary).toBeDisabled()

    await text.fill('x'.repeat(SYSTEM_PROMPT_MAX_LENGTH))

    await expect.element(panel.getByRole('status')).not.toBeInTheDocument()
    await expect.element(save).toBeEnabled()
    await expect.element(toLibrary).toBeEnabled()
  })

  it('shows its Setup command, saying when it runs, and saves an edit', async () => {
    const tree = savedTree({title: 'Trip', setupCommand: 'npm install'})
    const main = fakeMain({trees: [tree]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')
    const region = panel.getByRole('region', {name: 'Setup command'})
    const command = region.getByRole('textbox', {name: 'Setup command'})
    const save = region.getByRole('button', {name: 'Save', exact: true})

    await expect.element(command).toHaveValue('npm install')
    await expect
      .element(
        region.getByText(
          'Runs in a new copy of this Tree’s files each time you branch, before the AI starts, outside the Sandbox. Use it to install what the copy needs, such as npm install.'
        )
      )
      .toBeVisible()
    await expect.element(save).toBeDisabled()

    await command.fill(' npm install ')
    await expect.element(save).toBeDisabled()

    await command.fill(' bun install ')
    await save.click()

    await expect.element(command).toHaveValue('bun install')
    await expect.element(save).toBeDisabled()
    expect(sentOf(main, 'tree.set-setup-command')).toEqual([
      {
        type: 'tree.set-setup-command',
        treeId: tree.id,
        command: ' bun install ',
      },
    ])
  })

  it('clears its Setup command when saved empty', async () => {
    const tree = savedTree({title: 'Trip', setupCommand: 'npm install'})
    const main = fakeMain({trees: [tree]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')
    const region = panel.getByRole('region', {name: 'Setup command'})
    const save = region.getByRole('button', {name: 'Save', exact: true})

    await region.getByRole('textbox', {name: 'Setup command'}).fill('')
    await save.click()

    await expect.element(save).toBeDisabled()
    expect(sentOf(main, 'tree.set-setup-command')).toEqual([
      {type: 'tree.set-setup-command', treeId: tree.id, command: ''},
    ])
  })

  it('follows its Tools changed elsewhere', async () => {
    const tree = savedTree({title: 'Trip'})
    const main = fakeMain({trees: [tree]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')

    const skills = panel
      .getByRole('group', {name: 'Built in · Claude'})
      .getByRole('switch', {name: 'Built-in Skills'})

    await expect.element(skills).not.toBeChecked()

    main.publish({
      type: 'TREE_CHANGED',
      tree: {...tree, tools: {...tree.tools, claudeBuiltInSkills: true}},
    })

    await expect.element(skills).toBeChecked()
  })

  it('turns on an MCP server added in Settings → Tools from its toast, in the Tree open behind Settings', async () => {
    const tree = savedTree({title: 'Trip'})

    const transport = {
      type: 'http',
      url: 'https://example.com/mcp',
      headers: {},
    } as const

    const main = fakeMain({
      trees: [tree, savedTree({title: 'Other'})],
      mcpImports: {
        codex: {
          servers: [{name: 'Calendar', transport}],
          dropped: [],
          file: '/x',
        },
      },
    })

    await renderApp(main)
    await treeRow('Trip').click()

    await sidebar().getByRole('button', {name: 'Settings'}).click()
    const settings = page.getByRole('dialog', {name: 'Settings'})
    await settings
      .getByRole('navigation', {name: 'Settings sections'})
      .getByRole('button', {name: 'Tools'})
      .click()
    await settings.getByRole('button', {name: 'Import from Codex'}).click()
    await page.getByRole('button', {name: 'Turn on in this Tree'}).click()
    await userEvent.keyboard('{Escape}')

    const panel = await openTreePanel('Trip')

    await expect
      .element(
        panel
          .getByRole('group', {name: 'MCP servers'})
          .getByRole('switch', {name: 'Calendar'})
      )
      .toBeChecked()
    expect(sentOf(main, 'tree.set-mcp-server')).toEqual([
      {
        type: 'tree.set-mcp-server',
        treeId: tree.id,
        serverId: 'calendar',
        on: true,
      },
    ])
  })

  it('gives the Tree its own Permission mode, or the global one, from its next Reply', async () => {
    const tree = savedTree({title: 'Trip', permissionMode: 'auto'})
    const main = fakeMain({trees: [tree]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')
    const group = panel.getByRole('group', {name: 'Permission mode'})

    const global = group.getByRole('radio', {
      name: 'Use the global mode (Full access)',
    })

    await expect
      .element(group)
      .toHaveAccessibleDescription('Applies to this Tree from its next Reply.')
    await expect
      .element(group.getByRole('radio', {name: 'Auto', exact: true}))
      .toBeChecked()

    await global.click()

    await expect.element(global).toBeChecked()
    expect(sentOf(main, 'tree.set-permission-mode')).toEqual([
      {type: 'tree.set-permission-mode', treeId: tree.id, mode: null},
    ])
  })

  it('lists its “Always allow in this Tree” grants in plain words, and revokes one', async () => {
    const host = {kind: 'host', host: 'example.com'} as const

    const tree = savedTree({
      title: 'Trip',
      grants: [
        {kind: 'edits-in-tree'},
        {kind: 'edit', path: '/Users/sam/notes.txt'},
        {kind: 'command', command: 'npm test'},
        {kind: 'command', command: 'brew install jq', outsideSandbox: true},
        host,
        {kind: 'mcp-tool', server: 'github', tool: 'search'},
        {kind: 'tool', name: 'WebFetch'},
      ],
    })

    const main = fakeMain({trees: [tree]})
    await renderApp(main)

    const panel = await openTreePanel('Trip')

    const grants = panel.getByRole('region', {
      name: 'Always allowed in this Tree',
    })

    const expected = [
      'Edit any of this Tree’s files',
      'Edit /Users/sam/notes.txt',
      'Run npm test',
      'Run brew install jq outside the Sandbox',
      'Connect to example.com',
      'Use search from github',
      'Use WebFetch',
    ]

    expect(grants.getByRole('listitem').elements()).toHaveLength(7)

    for (const [index, text] of expected.entries()) {
      await expect
        .element(grants.getByRole('listitem').nth(index).getByText(text))
        .toBeVisible()
    }

    await grants
      .getByRole('listitem')
      .filter({hasText: 'Connect to example.com'})
      .getByRole('button', {name: 'Revoke'})
      .click()

    await expect
      .element(grants.getByText('Connect to example.com'))
      .not.toBeInTheDocument()
    expect(sentOf(main, 'tree.revoke-grant')).toEqual([
      {type: 'tree.revoke-grant', treeId: tree.id, grant: host},
    ])
  })

  it('opens from the list of Trees with their own mode in Settings → Permissions, which closes', async () => {
    await renderApp(
      fakeMain({
        trees: [
          savedTree({title: 'Trip', permissionMode: 'supervised'}),
          savedTree({title: 'Other'}),
        ],
      })
    )

    await sidebar().getByRole('button', {name: 'Settings'}).click()
    const settings = page.getByRole('dialog', {name: 'Settings'})
    await settings
      .getByRole('navigation', {name: 'Settings sections'})
      .getByRole('button', {name: 'Permissions'})
      .click()
    await settings
      .getByRole('button', {name: '1 Tree uses its own mode'})
      .click()
    await settings.getByRole('button', {name: 'Trip'}).click()

    const panel = page.getByRole('dialog', {name: 'Tree panel'})
    await expect.element(panel).toBeVisible()
    await expect
      .element(
        page.getByRole('dialog', {name: 'Settings', includeHidden: true})
      )
      .not.toBeInTheDocument()
    await expect
      .element(
        panel
          .getByRole('group', {name: 'Permission mode'})
          .getByRole('radio', {name: 'Supervised'})
      )
      .toBeChecked()
  })
})

function deleteDialog() {
  return page.getByRole('alertdialog')
}

async function expectDeleteTreeMessage() {
  await expect
    .element(deleteDialog().getByRole('heading'))
    .toHaveTextContent('Delete Tree?')
  await expect
    .element(
      deleteDialog().getByText(
        'This Tree will be permanently deleted. This can’t be undone.'
      )
    )
    .toBeVisible()
}

async function askToDelete(name: string) {
  await sidebar()
    .getByRole('button', {name: `Actions for ${name}`})
    .click()
  await page.getByRole('menuitem', {name: 'Delete…'}).click()
  await expect.element(deleteDialog()).toBeVisible()
}

describe('deleting a Tree', () => {
  it('asks first, and Cancel keeps it', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
    await renderApp(main)

    await askToDelete('Draft')
    await expectDeleteTreeMessage()

    await deleteDialog().getByRole('button', {name: 'Cancel'}).click()

    await expect.element(deleteDialog()).not.toBeInTheDocument()
    await expect.element(treeRow('Draft')).toBeVisible()
    expect(sentOf(main, 'trees.delete')).toEqual([])
  })

  it('deletes the open Tree on Delete, closing it and dropping its row', async () => {
    const tree = savedTree({firstLine: 'Plan a week in Lisbon'})
    const other = savedTree({title: 'Other'})
    const main = fakeMain({trees: [tree, other]})
    await renderApp(main)
    await treeRow('Plan a week in Lisbon').click()
    await expect
      .element(page.getByRole('heading', {name: 'Plan a week in Lisbon'}))
      .toBeVisible()

    await askToDelete('Plan a week in Lisbon')
    await deleteDialog().getByRole('button', {name: 'Delete'}).click()

    expect(sentOf(main, 'trees.delete')).toEqual([
      {type: 'trees.delete', treeIds: [tree.id]},
    ])
    await expect
      .element(treeRow('Plan a week in Lisbon'))
      .not.toBeInTheDocument()
    await expect.element(treeRow('Other')).toBeVisible()
    await expect
      .element(page.getByRole('main').getByText('No Tree open'))
      .toBeVisible()
  })

  it('deletes a Tree, saying Deleting… until main answers', async () => {
    const tree = savedTree({title: 'Busy'})
    const main = fakeMain({trees: [tree]})
    const answered = Promise.withResolvers<void>()
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) => {
        if (command.type === 'trees.delete') await answered.promise

        return main.send(command)
      }) as Bridge['send'],
    }
    await render(<App />, {wrapper: FullHeight})

    await askToDelete('Busy')
    await deleteDialog().getByRole('button', {name: 'Delete'}).click()

    await expect
      .element(deleteDialog().getByRole('button', {name: 'Deleting…'}))
      .toBeDisabled()

    answered.resolve()

    await expect.element(treeRow('Busy')).not.toBeInTheDocument()
    await expect.element(deleteDialog()).not.toBeInTheDocument()
  })

  it('says in its dialog why main refused to delete it, and keeps its row', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Kept'})]})
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) =>
        command.type === 'trees.delete'
          ? {
              ok: false,
              error: {code: 'handler-failed', message: 'The disk is full.'},
            }
          : main.send(command)) as Bridge['send'],
    }
    await render(<App />, {wrapper: FullHeight})

    await askToDelete('Kept')
    await deleteDialog().getByRole('button', {name: 'Delete'}).click()

    await expect
      .element(deleteDialog().getByRole('alert'))
      .toHaveTextContent('The disk is full.')
    await expect
      .element(deleteDialog().getByRole('button', {name: 'Delete'}))
      .toBeEnabled()

    await deleteDialog().getByRole('button', {name: 'Cancel'}).click()
    await expect.element(treeRow('Kept')).toBeVisible()
  })
})

interface Point {
  x: number
  y: number
}

function centerOf(element: Element): Point {
  const rect = element.getBoundingClientRect()

  return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2}
}

async function press(at: Point) {
  const mouse = {...at, button: 'left', clickCount: 1} as const
  await cdp().send('Input.dispatchMouseEvent', {...mouse, type: 'mousePressed'})

  return async () =>
    cdp().send('Input.dispatchMouseEvent', {...mouse, type: 'mouseReleased'})
}

async function drag(element: Element, by: Point) {
  const from = centerOf(element)
  const mouse = {button: 'left', clickCount: 1} as const

  await cdp().send('Input.dispatchMouseEvent', {
    ...mouse,
    type: 'mousePressed',
    ...from,
  })

  for (let step = 1; step <= 5; step++) {
    await cdp().send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      button: 'left',
      buttons: 1,
      x: from.x + (by.x * step) / 5,
      y: from.y + (by.y * step) / 5,
    })
  }

  await cdp().send('Input.dispatchMouseEvent', {
    ...mouse,
    type: 'mouseReleased',
    x: from.x + by.x,
    y: from.y + by.y,
  })
}

/** Playwright's `dblClick` refuses an element with no width, as the handle is. */
async function doubleClick(element: Element) {
  const at = {...centerOf(element), button: 'left'} as const

  for (const clickCount of [1, 2]) {
    await cdp().send('Input.dispatchMouseEvent', {
      ...at,
      clickCount,
      type: 'mousePressed',
    })
    await cdp().send('Input.dispatchMouseEvent', {
      ...at,
      clickCount,
      type: 'mouseReleased',
    })
  }
}

function layoutUpdates(main: FakeMain) {
  return main.sent.filter(command => command.type === 'layout.update')
}

function sidebarWidth() {
  return sidebar().element().getBoundingClientRect().width
}

function sidebarRight() {
  return sidebar().element().getBoundingClientRect().right
}

function sidebarPanel() {
  const panel = sidebar().element().closest('[data-panel]')

  if (!panel) throw new Error('No sidebar panel')

  return panel
}

function canvasLeft() {
  return (
    document
      .querySelector('[data-slot="sidebar-inset"]')
      ?.getBoundingClientRect().left ?? 0
  )
}

async function nextFrame() {
  return new Promise(resolve => {
    requestAnimationFrame(resolve)
  })
}

async function renderAppInRoom(main: FakeMain, width: string) {
  globalThis.window.uz = main
  const room = document.createElement('div')
  room.style.height = '100vh'
  room.style.width = width
  document.body.append(room)
  onTestFinished(() => room.remove())

  await render(<App />, {container: room})

  return room
}

function savedSidebarWidth() {
  return getComputedStyle(sidebar().element()).getPropertyValue(
    '--sidebar-width'
  )
}

function widthHandle() {
  return page.getByRole('separator', {name: 'Sidebar width'}).element()
}

describe('the sidebar’s width', () => {
  it('follows a drag of its edge from 290 to 640 px, saving only where the drag ends, and a double-click resets it', async () => {
    const main = fakeMain()
    await renderApp(main)
    await expect.poll(sidebarWidth).toBe(290)

    await drag(widthHandle(), {x: 110, y: 0})
    await expect.poll(sidebarWidth).toBe(400)
    expect(layoutUpdates(main)).toEqual([
      {type: 'layout.update', changes: {sidebarWidth: 400}},
    ])

    await drag(widthHandle(), {x: 500, y: 0})
    await expect.poll(sidebarWidth).toBe(640)

    await doubleClick(widthHandle())
    await expect.poll(sidebarWidth).toBe(290)

    await drag(widthHandle(), {x: -100, y: 0})
    await expect.poll(sidebarWidth).toBe(290)
    expect(layoutUpdates(main)).toEqual([
      {type: 'layout.update', changes: {sidebarWidth: 400}},
      {type: 'layout.update', changes: {sidebarWidth: 640}},
      {type: 'layout.update', changes: {sidebarWidth: 290}},
    ])
  })

  it('slides open at its full width, even when the window resizes mid-slide', async () => {
    const room = await renderAppInRoom(
      fakeMain({layout: {sidebarOpen: false}}),
      '1280px'
    )

    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)

    await freezeSlides()
    await userEvent.keyboard('{Meta>}b{/Meta}')

    await expect.poll(() => flexGrowTransition(sidebarPanel())).toBeDefined()
    const first = flexGrowTransition(sidebarPanel())
    room.style.width = '1000px'
    await expect.poll(() => flexGrowTransition(sidebarPanel())).not.toBe(first)
    const transition = flexGrowTransition(sidebarPanel())

    if (!transition) throw new Error('No flex-grow transition')

    transition.currentTime = 200
    await nextFrame()
    await nextFrame()
    expect(sidebarRight()).toBeGreaterThan(0)
    expect(sidebarRight()).toBeLessThan(290)
    expect(sidebarWidth()).toBe(290)
  })

  it('follows a drag at once after it slides closed and open again', async () => {
    await renderApp(fakeMain())
    await expect.poll(sidebarRight).toBe(290)

    await userEvent.keyboard('{Meta>}b{/Meta}')
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)
    await userEvent.keyboard('{Meta>}b{/Meta}')
    await expect.poll(sidebarRight).toBe(290)
    await expect
      .poll(() => panelGroup(widthHandle()).hasAttribute('data-toggling'))
      .toBe(false)

    await drag(widthHandle(), {x: 110, y: 0})
    expect(canvasLeft()).toBe(400)
  })

  it('follows a drag at once when its edge is pressed before it finishes sliding open', async () => {
    await renderApp(fakeMain({layout: {sidebarOpen: false}}))
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)

    await freezeSlides()
    await userEvent.keyboard('{Meta>}b{/Meta}')
    await holdSlide(sidebarPanel(), 0.999)
    await expect.poll(sidebarRight).toBeCloseTo(290, 0)

    await drag(widthHandle(), {x: 110, y: 0})
    expect(canvasLeft()).toBe(400)
  })

  it('jumps to its full width when its edge is pressed partway through sliding open', async () => {
    await renderApp(fakeMain({layout: {sidebarOpen: false}}))
    await expect.poll(sidebarRight).toBeLessThanOrEqual(0)

    await freezeSlides()
    await userEvent.keyboard('{Meta>}b{/Meta}')
    await holdSlide(sidebarPanel(), 0.5)
    await expect.poll(sidebarRight).toBeGreaterThan(0)
    expect(sidebarRight()).toBeLessThan(289)

    const release = await press(centerOf(widthHandle()))
    expect(sidebarRight()).toBe(290)
    await release()
  })

  it('opens as wide as it was saved', async () => {
    await renderApp(fakeMain({layout: {sidebarWidth: 500}}))

    await expect.poll(sidebarWidth).toBe(500)
  })

  it('opens as wide as it was saved when it mounts with no width, then gets some', async () => {
    const room = await renderAppInRoom(
      fakeMain({layout: {sidebarWidth: 400}}),
      '0px'
    )

    await expect.poll(savedSidebarWidth).toBe('400px')

    room.style.width = '1000px'

    await expect.poll(sidebarWidth).toBe(400)
  })
})

describe('working in a folder', () => {
  const notes = '/Users/sam/Documents/notes'
  const empty = '/Users/sam/Documents/empty'

  it('picks a folder from the ⋯ menu, offers an empty one when the folder isn’t, and then shows the folder in the Files header, says its files show once a Prompt is sent, and offers no second one', async () => {
    const main = fakeMain({
      trees: [savedTree({title: 'Draft'})],
      pickedFolders: [notes, empty],
      notEmptyFolders: [notes],
    })

    await renderApp(main)
    await treeRow('Draft').click()

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    await page.getByRole('menuitem', {name: 'Work in a folder…'}).click()

    const dialog = page.getByRole('alertdialog')
    await expect
      .element(dialog.getByText(/that folder isn’t empty/u))
      .toBeVisible()
    await dialog.getByRole('button', {name: 'Pick an empty folder…'}).click()

    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(section('Files').getByText(empty)).toBeVisible()
    await expect
      .element(
        section('Files').getByText(
          'The folder’s files show here once you send a Prompt.'
        )
      )
      .toBeVisible()
    expect(sentOf(main, 'tree.work-in-folder')).toMatchObject([
      {treeId: main.trees[0]?.id, folder: null},
      {treeId: main.trees[0]?.id, folder: null},
    ])

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    await expect
      .element(page.getByRole('menuitem', {name: 'Delete…'}))
      .toBeVisible()
    await expect
      .element(page.getByRole('menuitem', {name: 'Work in a folder…'}))
      .not.toBeInTheDocument()
  })

  it('moves the Tree’s files from the ⋯ menu only into an empty folder, without saying the Tree has files, and then offers no second move', async () => {
    const main = fakeMain({
      trees: [savedTree({title: 'Draft'})],
      pickedFolders: [notes, empty],
      notEmptyFolders: [notes],
    })

    await renderApp(main)
    await treeRow('Draft').click()

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    await page
      .getByRole('menuitem', {name: 'Move the Tree’s files to a folder…'})
      .click()

    const dialog = page.getByRole('alertdialog')
    await expect
      .element(
        dialog.getByText(
          'That folder isn’t empty. The Tree’s files move only into a new or empty folder, so two sets of files are never mixed.'
        )
      )
      .toBeVisible()
    await dialog.getByRole('button', {name: 'Pick an empty folder…'}).click()

    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(section('Files').getByText(empty)).toBeVisible()
    expect(sentOf(main, 'tree.move-files-to-folder')).toMatchObject([
      {treeId: main.trees[0]?.id, folder: null},
      {treeId: main.trees[0]?.id, folder: null},
    ])
    expect(sentOf(main, 'tree.work-in-folder')).toEqual([])

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    await expect
      .element(page.getByRole('menuitem', {name: 'Delete…'}))
      .toBeVisible()
    await expect
      .element(
        page.getByRole('menuitem', {
          name: 'Move the Tree’s files to a folder…',
        })
      )
      .not.toBeInTheDocument()
  })

  it('opens no dialog when the user cancels the picker, and lets them try again', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Draft'})]})

    await renderApp(main)
    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    await page.getByRole('menuitem', {name: 'Work in a folder…'}).click()
    await expect.poll(() => sentOf(main, 'tree.work-in-folder')).toHaveLength(1)

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    const workInFolder = page.getByRole('menuitem', {name: 'Work in a folder…'})
    await expect.element(workInFolder).toBeEnabled()
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()

    await workInFolder.click()
    await expect.poll(() => sentOf(main, 'tree.work-in-folder')).toHaveLength(2)
  })

  it('shows main’s refusal in plain words, with nothing to pick', async () => {
    const main = fakeMain({trees: [savedTree({title: 'Draft'})]})
    globalThis.window.uz = {
      ...main,
      send: (async (command: Command) =>
        command.type === 'tree.work-in-folder'
          ? {
              ok: false,
              error: {
                code: 'handler-failed',
                message: 'That folder has too many files.',
              },
            }
          : main.send(command)) as Bridge['send'],
    }
    await render(<App />, {wrapper: FullHeight})

    await sidebar().getByRole('button', {name: 'Actions for Draft'}).click()
    await page.getByRole('menuitem', {name: 'Work in a folder…'}).click()

    const dialog = page.getByRole('alertdialog')
    await expect
      .element(dialog.getByText('That folder has too many files.'))
      .toBeVisible()
    await expect
      .element(dialog.getByRole('button', {name: 'Pick an empty folder…'}))
      .not.toBeInTheDocument()
    await dialog.getByRole('button', {name: 'OK'}).click()
    await expect.element(dialog).not.toBeInTheDocument()
  })
})

function section(name: 'Trees' | 'Files' | 'Usage') {
  return page.getByRole('region', {name})
}

function heightOf(name: 'Trees' | 'Files' | 'Usage') {
  return section(name).element().getBoundingClientRect().height
}

function header(name: 'Trees' | 'Files' | 'Usage') {
  return section(name).getByRole('button', {name, exact: true})
}

function sectionPanel(name: 'Trees' | 'Files' | 'Usage') {
  const panel = section(name).element().closest('[data-panel]')

  if (!panel) throw new Error(`No ${name} panel`)

  return panel
}

function dividers() {
  return sidebar()
    .getByRole('separator')
    .elements()
    .filter(
      element => element.getAttribute('aria-orientation') === 'horizontal'
    )
}

function divider(index: number) {
  const found = dividers()[index]

  if (!found) throw new Error(`No divider ${index}`)

  return found
}

function flexGrowTransition(element: Element) {
  return element
    .getAnimations()
    .find(
      animation =>
        animation instanceof CSSTransition &&
        animation.transitionProperty === 'flex-grow'
    )
}

async function setPlaybackRate(playbackRate: number) {
  await cdp().send('Animation.setPlaybackRate', {playbackRate})
}

async function freezeSlides() {
  await cdp().send('Animation.enable')
  await setPlaybackRate(0)
  onTestFinished(async () => setPlaybackRate(1))
}

function panelGroup(element: Element) {
  const group = element.closest('[data-group]')

  if (!group) throw new Error('No panel group')

  return group
}

/** Moves every panel in the slide, since their sizes share one space. */
async function holdSlide(panel: Element, share: number) {
  await expect.poll(() => flexGrowTransition(panel)).toBeDefined()

  for (const sibling of panelGroup(panel).children) {
    const transition = flexGrowTransition(sibling)
    const end = transition?.effect?.getComputedTiming().endTime

    if (transition && end !== undefined) {
      transition.currentTime = Number(end) * share
    }
  }
}

function savedSections(main: FakeMain) {
  return layoutUpdates(main).map(command => command.changes.sidebarSections)
}

describe('the sidebar’s sections', () => {
  it('collapses Files to its header and expands it to the height it had, saving each', async () => {
    const main = fakeMain()
    await renderApp(main)
    await expect.poll(() => heightOf('Files')).toBeGreaterThan(180)
    const before = {trees: heightOf('Trees'), files: heightOf('Files')}

    const headerHeight = header('Files')
      .element()
      .getBoundingClientRect().height

    await header('Files').click()

    await expect
      .element(header('Files'))
      .toHaveAttribute('aria-expanded', 'false')
    await expect.poll(() => heightOf('Files')).toBe(headerHeight)
    expect(heightOf('Trees')).toBeGreaterThan(before.trees)
    expect(savedSections(main)).toEqual([
      {
        trees: {size: 55, collapsed: false},
        files: {size: 30, collapsed: true},
        usage: {size: 15, collapsed: false},
      },
    ])

    await header('Files').click()

    await expect.poll(() => heightOf('Files')).toBeCloseTo(before.files, 0)
    expect(heightOf('Trees')).toBeCloseTo(before.trees, 0)
    expect(savedSections(main).at(-1)).toEqual({
      trees: {size: 55, collapsed: false},
      files: {size: 30, collapsed: false},
      usage: {size: 15, collapsed: false},
    })
  })

  it('keeps the open sections’ split beside a collapsed one when the window grows', async () => {
    const {container} = await renderApp(fakeMain())
    const frame = container.firstElementChild

    if (!(frame instanceof HTMLElement)) throw new Error('No frame')

    const headerHeight = header('Files')
      .element()
      .getBoundingClientRect().height

    await header('Files').click()
    await expect.poll(() => heightOf('Files')).toBe(headerHeight)
    const split = heightOf('Trees') / heightOf('Usage')

    frame.style.height = '200vh'
    await expect.poll(() => heightOf('Files')).toBeCloseTo(headerHeight, 0)

    expect(heightOf('Trees') / heightOf('Usage')).toBeCloseTo(split, 1)
  })

  it('opens with the split and collapsed sections it was saved with', async () => {
    await renderApp(
      fakeMain({
        layout: {
          sidebarSections: {
            trees: {size: 40, collapsed: false},
            files: {size: 30, collapsed: true},
            usage: {size: 30, collapsed: false},
          },
        },
      })
    )
    await expect
      .element(header('Files'))
      .toHaveAttribute('aria-expanded', 'false')

    const headerHeight = header('Files')
      .element()
      .getBoundingClientRect().height

    await expect.poll(() => heightOf('Files')).toBe(headerHeight)
    expect(heightOf('Trees') / heightOf('Usage')).toBeCloseTo(40 / 30, 1)
  })

  it('saves a divider’s drag once it ends, and a double-click resets the split', async () => {
    const main = fakeMain()
    await renderApp(main)
    await expect.poll(() => heightOf('Files')).toBeGreaterThan(180)
    const before = {trees: heightOf('Trees'), files: heightOf('Files')}

    await drag(divider(0), {x: 0, y: -100})

    await expect
      .poll(() => heightOf('Trees'))
      .toBeCloseTo(before.trees - 100, 0)
    expect(heightOf('Files')).toBeCloseTo(before.files + 100, 0)
    expect(savedSections(main)).toHaveLength(1)
    const [dragged] = savedSections(main)
    expect(dragged?.trees.size).toBeLessThan(55)
    expect(dragged?.usage).toEqual({size: 15, collapsed: false})

    await userEvent.dblClick(divider(0))

    await expect.poll(() => heightOf('Trees')).toBeCloseTo(before.trees, 0)
    expect(savedSections(main).at(-1)).toEqual({
      trees: {size: 55, collapsed: false},
      files: {size: 30, collapsed: false},
      usage: {size: 15, collapsed: false},
    })
  })

  it('follows a divider’s drag at once when it is pressed before a section finishes sliding open', async () => {
    await renderApp(
      fakeMain({
        layout: {
          sidebarSections: {
            trees: {size: 55, collapsed: false},
            files: {size: 30, collapsed: true},
            usage: {size: 15, collapsed: false},
          },
        },
      })
    )
    await expect
      .element(header('Files'))
      .toHaveAttribute('aria-expanded', 'false')

    await freezeSlides()
    await header('Files').click()
    await holdSlide(sectionPanel('Files'), 0.999)
    await expect.poll(() => heightOf('Files')).toBeGreaterThan(180)
    const before = {trees: heightOf('Trees'), files: heightOf('Files')}

    await drag(divider(0), {x: 0, y: -100})
    expect(heightOf('Trees')).toBeCloseTo(before.trees - 100, 0)
    expect(heightOf('Files')).toBeCloseTo(before.files + 100, 0)
  })

  it('stops each section at its minimum height', async () => {
    const main = fakeMain()
    await renderApp(main)
    await expect.poll(() => heightOf('Files')).toBeGreaterThan(180)

    await drag(divider(0), {x: 0, y: -800})
    await expect.poll(() => heightOf('Trees')).toBeCloseTo(120, 0)

    await drag(divider(1), {x: 0, y: 800})
    await expect.poll(() => heightOf('Usage')).toBeCloseTo(90, 0)

    await drag(divider(0), {x: 0, y: 800})
    await expect.poll(() => heightOf('Files')).toBeCloseTo(180, 0)
    expect(heightOf('Usage')).toBeCloseTo(90, 0)
  })

  it('follows a divider drag at once after a section collapses and expands', async () => {
    await renderApp(fakeMain())
    await expect.poll(() => heightOf('Files')).toBeGreaterThan(180)
    const open = heightOf('Files')

    await header('Files').click()
    await expect
      .element(header('Files'))
      .toHaveAttribute('aria-expanded', 'false')
    await header('Files').click()
    await expect.poll(() => heightOf('Files')).toBeCloseTo(open, 0)

    const trees = heightOf('Trees')
    await drag(divider(0), {x: 0, y: 40})
    expect(heightOf('Trees')).toBeCloseTo(trees + 40, 0)
  })

  it('keeps the dividers beside a collapsed section from moving', async () => {
    const main = fakeMain()
    await renderApp(main)

    const headerHeight = header('Files')
      .element()
      .getBoundingClientRect().height

    await header('Files').click()
    await expect.poll(() => heightOf('Files')).toBe(headerHeight)
    const before = {trees: heightOf('Trees'), usage: heightOf('Usage')}

    await drag(divider(0), {x: 0, y: -100})
    await drag(divider(1), {x: 0, y: 100})

    expect(heightOf('Trees')).toBe(before.trees)
    expect(heightOf('Usage')).toBe(before.usage)
    expect(savedSections(main)).toHaveLength(1)
  })
})

interface SavedTurn {
  text: string
  files?: ChangedFile[]
  snapshot: FakeSnapshot
}

function savedThread(tree: Tree, ...turns: SavedTurn[]) {
  const prompts: Prompt[] = []
  const replies: Reply[] = []
  const snapshots: Record<string, FakeSnapshot> = {}

  for (const [nth, turn] of turns.entries()) {
    const createdAt = new Date(
      Date.parse(receivedAt) + nth * MINUTE
    ).toISOString()

    const prompt: Prompt = {
      id: crypto.randomUUID(),
      treeId: tree.id,
      parentReplyId: replies.at(-1)?.id ?? null,
      text: `Prompt ${nth + 1}`,
      attachments: [],
      userEdit: [],
      createdAt,
    }

    const reply: Reply = {
      id: crypto.randomUUID(),
      treeId: tree.id,
      promptId: prompt.id,
      provider: 'claude',
      model: 'fake',
      status: 'complete',
      content: [{type: 'text', text: turn.text}],
      contextSize: null,
      contextWindow: null,
      failure: null,
      compacted: false,
      rebuilt: false,
      subagents: [],
      systemPromptId: tree.systemPrompt.id,
      files: turn.files ?? [],
      createdAt,
    }

    prompts.push(prompt)
    replies.push(reply)
    snapshots[reply.id] = turn.snapshot
  }

  return {trees: [tree], prompts, replies, snapshots}
}

function filesSection() {
  return page.getByRole('region', {name: 'Files'})
}

function fileRows() {
  const host = filesSection().element().querySelector('file-tree-container')
  const rows = host?.shadowRoot?.querySelectorAll('[data-item-path]') ?? []

  return [...rows].flatMap(row =>
    row.getAttribute('data-item-type') === 'folder'
      ? []
      : [
          [
            row.getAttribute('data-item-path'),
            row.getAttribute('data-item-git-status'),
          ],
        ]
  )
}

function fileRow(path: string) {
  const host = filesSection().element().querySelector('file-tree-container')
  const row = host?.shadowRoot?.querySelector(`[data-item-path="${path}"]`)

  if (!row) throw new Error(`${path} is not in the Files section`)

  return page.elementLocator(row)
}

function turnNode(text: string) {
  const box = page.getByText(text).element().closest('.react-flow__node')

  if (!box) throw new Error(`${text} is not on the canvas`)

  return page.elementLocator(box)
}

function preview() {
  return page.getByRole('dialog', {name: 'File preview'})
}

const earlier = {
  text: 'Reply one',
  files: [{path: 'notes.md', change: 'created', size: 12}],
  snapshot: {
    onDisk: false,
    endsThread: false,
    files: [treeFile('notes.md', {change: 'created'})],
  },
} satisfies SavedTurn

const latest = {
  text: 'Reply two',
  files: [
    {path: 'notes.md', change: 'edited', size: 20},
    {path: 'src/plan.txt', change: 'created', size: 5},
    {path: 'old.txt', change: 'deleted', size: null},
  ],
  snapshot: {
    onDisk: true,
    endsThread: true,
    files: [
      treeFile('notes.md', {change: 'edited', size: 20}),
      treeFile('old.txt', {change: 'deleted'}),
      treeFile('readme.txt'),
      treeFile('src/plan.txt', {change: 'created', size: 5}),
    ],
  },
} satisfies SavedTurn

async function openTreeOf(main: FakeMain, title: string) {
  await renderApp(main)
  await treeRow(title).click()
  await expect.element(page.getByText('Reply two')).toBeVisible()
}

describe('the Files section', () => {
  it('shows the Snapshot where the Active Thread ends, deleted files too, each colored by what that Reply did, with its folders closed', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, earlier, latest))
    await openTreeOf(main, 'Notes')

    await expect.poll(fileRows).toEqual([
      ['notes.md', 'modified'],
      ['old.txt', 'deleted'],
      ['readme.txt', null],
    ])
    await fileRow('src/').click()

    await expect.poll(fileRows).toEqual([
      ['src/plan.txt', 'added'],
      ['notes.md', 'modified'],
      ['old.txt', 'deleted'],
      ['readme.txt', null],
    ])
    expect(sentOf(main, 'tree-files.list').at(-1)).toEqual({
      type: 'tree-files.list',
      treeId: tree.id,
      replyId: main.replies[1]?.id,
    })
    await expect
      .element(filesSection().getByText('as they were at an earlier Turn'))
      .not.toBeInTheDocument()
  })

  it('tells main the Reply it shows, and none once a Tree with no Reply opens', async () => {
    const tree = savedTree({title: 'Notes'})
    const empty = savedTree({title: 'Empty'})
    const saved = savedThread(tree, earlier, latest)
    const main = fakeMain({...saved, trees: [tree, empty]})
    await openTreeOf(main, 'Notes')

    await expect
      .poll(() => sentOf(main, 'tree-files.show').at(-1))
      .toEqual({
        type: 'tree-files.show',
        shown: {treeId: tree.id, replyId: main.replies[1]?.id},
      })

    await treeRow('Empty').click()

    await expect
      .poll(() => sentOf(main, 'tree-files.show').at(-1))
      .toEqual({
        type: 'tree-files.show',
        shown: null,
      })
  })

  it('follows the Reply the chat slideout opens at, then the leaf whose Input takes focus, keeping its folders open', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, earlier, latest))
    await openTreeOf(main, 'Notes')
    await expect.poll(fileRows).toHaveLength(3)
    await fileRow('src/').click()
    await expect.poll(fileRows).toHaveLength(4)

    await turnNode('Reply one')
      .getByRole('button', {name: 'Open in Chat mode'})
      .first()
      .click()

    await expect.poll(fileRows).toEqual([['notes.md', 'added']])

    // The slideout covers this Input, so it takes focus without a click.
    turnNode('Reply two')
      .getByRole('textbox', {name: 'Prompt'})
      .element()
      .focus()

    await expect
      .element(page.getByRole('dialog', {name: 'Chat'}))
      .not.toHaveAttribute('data-open')
    await expect.poll(fileRows).toHaveLength(4)
  })

  it('shows nothing of the last Tree’s files while another Tree’s load, and starts with its folders closed', async () => {
    const notes = savedTree({title: 'Notes'})
    const plans = savedTree({title: 'Plans'})
    const saved = savedThread(notes, earlier, latest)
    const other = savedThread(plans, {...latest, text: 'Reply elsewhere'})
    const held = Promise.withResolvers<void>()

    const main = fakeMain({
      trees: [notes, plans],
      prompts: [...saved.prompts, ...other.prompts],
      replies: [...saved.replies, ...other.replies],
      snapshots: {...saved.snapshots, ...other.snapshots},
    })

    const {send} = main

    main.send = (async (command: Command) => {
      if (command.type === 'tree-files.list' && command.treeId === plans.id) {
        await held.promise
      }

      return send(command)
    }) as Bridge['send']
    await openTreeOf(main, 'Notes')
    await expect.poll(fileRows).toHaveLength(3)
    await fileRow('src/').click()
    await expect.poll(fileRows).toHaveLength(4)

    // Its Turns are kept from the first visit, so the second swaps the Tree in
    // one render, with its files still loading.
    await treeRow('Plans').click()
    await expect.element(page.getByText('Reply elsewhere')).toBeVisible()
    await treeRow('Notes').click()
    await expect.element(page.getByText('Reply two')).toBeVisible()
    await fileRow('src/').click()
    await expect.poll(fileRows).toHaveLength(4)
    await treeRow('Plans').click()
    await expect.element(page.getByText('Reply elsewhere')).toBeVisible()
    expect(fileRows()).toEqual([])

    held.resolve()
    await expect.poll(fileRows).toHaveLength(3)
  })

  it('says files at an earlier Turn are as they were then, and saves a copy of them', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, earlier, latest))
    await openTreeOf(main, 'Notes')
    await turnNode('Reply one')
      .getByRole('button', {name: 'Open in Chat mode'})
      .first()
      .click()

    await expect
      .element(
        filesSection().getByText(
          'These files are as they were at an earlier Turn.'
        )
      )
      .toBeVisible()
    await filesSection().getByRole('button', {name: 'Save a copy…'}).click()

    expect(sentOf(main, 'tree-files.save-copy')).toEqual([
      {
        type: 'tree-files.save-copy',
        treeId: tree.id,
        replyId: main.replies[0]?.id,
      },
    ])
  })

  it('shows the files a Reply wrote once main says its files changed', async () => {
    const tree = savedTree({title: 'Notes'})

    const empty = {
      ...latest,
      files: [],
      snapshot: {onDisk: true, endsThread: true, files: []},
    }

    const main = fakeMain(savedThread(tree, empty))
    await renderApp(main)
    await treeRow('Notes').click()
    await expect
      .element(filesSection().getByText('No files yet.'))
      .toBeVisible()

    const [reply] = main.replies

    if (!reply) throw new Error('No Reply')

    main.snapshots[reply.id] = latest.snapshot
    main.publish({
      type: 'FILES_CHANGED',
      treeId: tree.id,
      replyId: reply.id,
      files: latest.files,
    })

    await expect.poll(fileRows).toHaveLength(3)
  })

  it('shows a file the user added by hand once main says the Tree’s folder changed', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, latest))
    await openTreeOf(main, 'Notes')
    await expect.poll(fileRows).toHaveLength(3)

    const [reply] = main.replies

    if (!reply) throw new Error('No Reply')

    main.snapshots[reply.id] = {
      ...latest.snapshot,
      files: [...latest.snapshot.files, treeFile('todo.txt')],
    }
    main.publish({type: 'FOLDER_CHANGED', treeId: tree.id})

    await expect.poll(fileRows).toContainEqual(['todo.txt', null])
  })
})

const FOLDER = '/Users/sam/Documents/notes'

function workingInFolder(
  fields: Partial<NonNullable<Tree['linkedFolder']>> = {}
) {
  const saved = savedThread(savedTree({title: 'Notes'}), earlier, latest)
  const [tree] = saved.trees
  const [inFolder] = saved.replies

  if (!tree || !inFolder) throw new Error('No Thread')

  const linkedFolder = {
    path: FOLDER,
    replyId: inFolder.id,
    sync: false,
    syncFailure: null,
  }

  return {
    ...saved,
    trees: [{...tree, linkedFolder: {...linkedFolder, ...fields}}],
  }
}

function folderActions() {
  return filesSection().getByRole('button', {name: 'Folder actions'})
}

function stopWorking() {
  return filesSection().getByRole('button', {
    name: 'Stop working in this folder…',
  })
}

function putThread() {
  return page.getByRole('menuitem', {name: 'Put this Thread in the folder'})
}

function keepInSync() {
  return page.getByRole('menuitemcheckbox', {
    name: 'Keep the folder in sync with the selected Thread',
  })
}

function refusing(main: FakeMain, type: Command['type'], message: string) {
  globalThis.window.uz = {
    ...main,
    send: (async (command: Command) =>
      command.type === type
        ? {ok: false, error: {code: 'handler-failed', message}}
        : main.send(command)) as Bridge['send'],
  }
}

describe('the folder a Tree works in', () => {
  it('puts the Thread the Files section shows in the folder, and offers it no more once that Thread is in it', async () => {
    const main = fakeMain(workingInFolder())
    await openTreeOf(main, 'Notes')

    await folderActions().click()
    await putThread().click()

    expect(sentOf(main, 'tree.put-thread-in-folder')).toEqual([
      {
        type: 'tree.put-thread-in-folder',
        treeId: main.trees[0]?.id,
        replyId: main.replies[1]?.id,
        replaceFolderFiles: false,
      },
    ])
    await folderActions().click()
    await expect.element(putThread()).toBeDisabled()
  })

  it('asks before putting a Thread in a folder no Thread is in, saying its files go for good but for those the app doesn’t save, and puts it once the user confirms', async () => {
    const main = fakeMain(workingInFolder({replyId: null}))
    await openTreeOf(main, 'Notes')

    await folderActions().click()
    await putThread().click()

    const dialog = page.getByRole('alertdialog')
    await expect
      .element(dialog)
      .toHaveAccessibleDescription(
        /files aren’t part of any Thread.*replaces all of them.*node_modules.*can’t be brought back/u
      )
    await dialog.getByRole('button', {name: 'Cancel'}).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(sentOf(main, 'tree.put-thread-in-folder')).toEqual([])

    await folderActions().click()
    await putThread().click()
    await dialog
      .getByRole('button', {name: 'Replace the folder’s files'})
      .click()

    await expect.element(dialog).not.toBeInTheDocument()
    expect(sentOf(main, 'tree.put-thread-in-folder')).toEqual([
      {
        type: 'tree.put-thread-in-folder',
        treeId: main.trees[0]?.id,
        replyId: main.replies[1]?.id,
        replaceFolderFiles: true,
      },
    ])
  })

  it('shows main’s refusal to put a Thread in the folder in plain words', async () => {
    const main = fakeMain(workingInFolder())
    refusing(
      main,
      'tree.put-thread-in-folder',
      'The folder can’t change while the AI writes a Reply.'
    )
    await render(<App />, {wrapper: FullHeight})
    await treeRow('Notes').click()

    await folderActions().click()
    await putThread().click()

    const dialog = page.getByRole('alertdialog')
    await expect
      .element(
        dialog.getByText('The folder can’t change while the AI writes a Reply.')
      )
      .toBeVisible()
    await dialog.getByRole('button', {name: 'OK'}).click()
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('keeps the folder in sync with the selected Thread once the user ticks it, and stops once they untick it', async () => {
    const main = fakeMain(workingInFolder())
    await openTreeOf(main, 'Notes')

    await folderActions().click()
    await expect.element(keepInSync()).not.toBeChecked()
    await keepInSync().click()
    await expect.element(keepInSync()).toBeChecked()

    await keepInSync().click()

    await expect.element(keepInSync()).not.toBeChecked()
    expect(
      sentOf(main, 'tree.set-folder-sync').map(command =>
        command.type === 'tree.set-folder-sync' ? command.sync : null
      )
    ).toEqual([true, false])
  })

  it('says the folder switches to the shown Thread once the AI finishes its Reply, only while sync is on and another Thread is in the folder', async () => {
    const main = fakeMain(workingInFolder({sync: true}))
    await openTreeOf(main, 'Notes')
    const [tree] = main.trees

    if (!tree?.linkedFolder) throw new Error('No folder')

    const note = filesSection().getByText(
      'The folder switches to this Thread once the AI finishes its Reply.'
    )

    await expect.poll(fileRows).toHaveLength(3)
    await expect.element(note).not.toBeInTheDocument()

    const ids = {treeId: tree.id, replyId: crypto.randomUUID()}
    main.publish({...ids, type: 'TEXT_DELTA', delta: 'Hi'})
    await expect.element(note).toBeVisible()

    main.publish({...ids, type: 'RUN_FINISHED', status: 'complete'})
    await expect.element(note).not.toBeInTheDocument()

    main.publish({...ids, type: 'TEXT_DELTA', delta: 'Hi'})
    await expect.element(note).toBeVisible()

    const unsynced = {...tree.linkedFolder, sync: false}

    main.publish({
      type: 'TREE_CHANGED',
      tree: {...tree, linkedFolder: unsynced},
    })
    await expect.element(note).not.toBeInTheDocument()

    main.publish({type: 'TREE_CHANGED', tree})
    await expect.element(note).toBeVisible()

    const shownInFolder = {
      ...tree.linkedFolder,
      replyId: main.replies[1]?.id ?? null,
    }

    main.publish({
      type: 'TREE_CHANGED',
      tree: {...tree, linkedFolder: shownInFolder},
    })
    await expect.element(note).not.toBeInTheDocument()
  })

  it('says why sync couldn’t put the shown Thread in the folder, naming Put this Thread in the folder to try again, only while the failure is the shown Thread’s', async () => {
    const main = fakeMain(workingInFolder({sync: true}))
    await openTreeOf(main, 'Notes')
    const [tree] = main.trees
    const [earlierReply, leaf] = main.replies

    if (!tree?.linkedFolder || !earlierReply || !leaf) {
      throw new Error('No folder')
    }

    const message = `The folder ${FOLDER} is gone. Put it back, then try again.`

    const note = filesSection().getByText(
      'The folder couldn’t switch to this Thread.',
      {exact: false}
    )

    await expect.poll(fileRows).toHaveLength(3)
    await expect.element(note).not.toBeInTheDocument()

    function syncFailed(replyId: string) {
      if (!tree?.linkedFolder) throw new Error('No folder')

      main.publish({
        type: 'TREE_CHANGED',
        tree: {
          ...tree,
          linkedFolder: {...tree.linkedFolder, syncFailure: {replyId, message}},
        },
      })
    }

    syncFailed(leaf.id)

    await expect.element(note).toBeVisible()
    await expect
      .element(filesSection().getByText(message, {exact: false}))
      .toBeVisible()
    await expect
      .element(
        filesSection().getByText(
          'To try again, choose “Put this Thread in the folder” from the ⋮ menu above.',
          {exact: false}
        )
      )
      .toBeVisible()

    syncFailed(earlierReply.id)

    await expect.element(note).not.toBeInTheDocument()
  })

  it('stops working in the folder once the user confirms, saying the folder stays as it is and the Tree goes on with its saved files', async () => {
    const main = fakeMain(workingInFolder())
    await openTreeOf(main, 'Notes')

    await stopWorking().click()
    const dialog = page.getByRole('alertdialog')
    await expect
      .element(dialog)
      .toHaveAccessibleDescription(
        /folder stays exactly as it is.*own copy of the files.*node_modules/u
      )
    await dialog.getByRole('button', {name: 'Cancel'}).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(sentOf(main, 'tree.stop-working-in-folder')).toEqual([])

    await stopWorking().click()
    await dialog
      .getByRole('button', {name: 'Stop working in this folder'})
      .click()

    await expect.element(dialog).not.toBeInTheDocument()
    await expect
      .element(filesSection().getByText(FOLDER))
      .not.toBeInTheDocument()
    expect(sentOf(main, 'tree.stop-working-in-folder')).toEqual([
      {type: 'tree.stop-working-in-folder', treeId: main.trees[0]?.id},
    ])
    await sidebar().getByRole('button', {name: 'Actions for Notes'}).click()
    await expect
      .element(page.getByRole('menuitem', {name: 'Work in a folder…'}))
      .toBeVisible()
  })

  it('shows main’s refusal to stop working in the folder', async () => {
    const main = fakeMain(workingInFolder())
    refusing(
      main,
      'tree.stop-working-in-folder',
      'The AI is writing a Reply in this Tree.'
    )
    await render(<App />, {wrapper: FullHeight})
    await treeRow('Notes').click()

    await stopWorking().click()
    const dialog = page.getByRole('alertdialog')
    await dialog
      .getByRole('button', {name: 'Stop working in this folder'})
      .click()

    await expect
      .element(dialog.getByText('The AI is writing a Reply in this Tree.'))
      .toBeVisible()
  })
})

describe('a file’s preview', () => {
  it('opens a file clicked in the tree, and opens it again after it was closed', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, earlier, latest))
    await openTreeOf(main, 'Notes')
    await expect.poll(fileRows).toHaveLength(3)

    await fileRow('readme.txt').click()

    await expect
      .element(preview().getByRole('heading'))
      .toHaveTextContent('readme.txt')
    await preview().getByRole('button', {name: 'Close preview'}).click()
    await expect.element(preview()).not.toBeInTheDocument()

    await fileRow('readme.txt').click()

    await expect.element(preview()).toBeVisible()
  })

  it('opens a chip’s file as it was at that chip’s Reply', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, earlier, latest))
    await openTreeOf(main, 'Notes')

    await turnNode('Reply one')
      .getByRole('button', {name: 'Open notes.md'})
      .click()

    await expect
      .element(preview().getByText('How this file looked at this Turn.'))
      .toBeVisible()
    expect(sentOf(main, 'tree-file.describe')).toEqual([
      {type: 'tree-file.describe', fileId: earlier.snapshot.files[0]?.id},
    ])
  })

  it('closes on Esc, leaving the chat slideout open', async () => {
    const tree = savedTree({title: 'Notes'})
    const main = fakeMain(savedThread(tree, earlier, latest))
    await openTreeOf(main, 'Notes')
    await turnNode('Reply two')
      .getByRole('button', {name: 'Open in Chat mode'})
      .first()
      .click()
    const slideout = page.getByRole('dialog', {name: 'Chat'})
    await expect.element(slideout).toBeVisible()

    await slideout.getByRole('button', {name: 'Open src/plan.txt'}).click()
    await expect.element(preview()).toBeVisible()
    await userEvent.keyboard('{Escape}')

    await expect.element(preview()).not.toBeInTheDocument()
    expect(slideout.element()).toHaveAttribute('data-open')
  })
})

describe('the Usage section', () => {
  it('lists each Provider’s windows, and once collapsed shows a ring for each Provider’s fullest window', async () => {
    const inThreeDays = new Date(Date.now() + 3 * 24 * 60 * MINUTE)

    await renderApp(
      fakeMain({
        usage: {
          claude: {
            windows: [
              {
                id: 'five_hour',
                minutes: 300,
                model: null,
                usedPercent: 34,
                resetsAt: null,
              },
              {
                id: 'seven_day',
                minutes: 10_080,
                model: null,
                usedPercent: 54,
                resetsAt: inThreeDays.toISOString(),
              },
            ],
            onCredits: false,
            readable: true,
            updatedAt: new Date().toISOString(),
          },
          chatgpt: null,
        },
      })
    )

    await expect.element(section('Usage').getByText('5-hour')).toBeVisible()
    await expect
      .element(section('Usage').getByRole('meter'))
      .not.toBeInTheDocument()

    await header('Usage').click()

    await expect
      .element(
        section('Usage').getByRole('meter', {name: 'Claude: 54% of weekly'})
      )
      .toBeVisible()
  })
})
