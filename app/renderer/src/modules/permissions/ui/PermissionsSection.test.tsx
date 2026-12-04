import type {PermissionMode} from '@uz/contract/permissions'
import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'

import {SettingsProvider} from '#modules/settings/main'
import {describe, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {fakeMain, savedTree} from '../fake-main'
import {MODES} from '../modes'
import {PermissionsSection} from './PermissionsSection'

async function renderSection(
  saved: Partial<Settings> = {},
  trees: readonly Tree[] = [],
  refusesSettings = false
) {
  const main = fakeMain({settings: saved, refusesSettings})
  globalThis.window.uz = main

  const screen = await render(
    <SettingsProvider>
      <PermissionsSection
        trees={trees}
        TreeTitle={Title}
        onOpenTreePanel={() => undefined}
      />
    </SettingsProvider>
  )

  return {main, screen}
}

function Title({tree}: {tree: Tree}) {
  return tree.title
}

function sentOf(main: ReturnType<typeof fakeMain>, type: string) {
  return main.sent.filter(command => command.type === type)
}

function onMode(title: string, permissionMode: PermissionMode | null) {
  return savedTree({title, permissionMode})
}

function group() {
  return page.getByRole('group', {name: 'Permission mode'})
}

it('offers the four modes, each saying what it lets the AI do without asking, with Full access picked by default', async () => {
  await renderSection()

  await expect
    .element(group())
    .toHaveAccessibleDescription(
      "Every Tree that doesn't use its own mode, from the next Reply."
    )
  await expect
    .element(group().getByRole('radio', {name: 'Full access'}))
    .toBeChecked()

  expect(group().getByRole('radio').elements()).toHaveLength(4)

  for (const {label, description} of MODES) {
    await expect
      .element(group().getByRole('radio', {name: label, exact: true}))
      .toHaveAccessibleDescription(description)
  }
})

it('saves the mode picked, and shows the saved one', async () => {
  const {main} = await renderSection({permissionMode: 'auto'})

  await expect
    .element(group().getByRole('radio', {name: 'Auto', exact: true}))
    .toBeChecked()

  await group().getByRole('radio', {name: 'Auto-accept edits'}).click()

  await expect
    .element(group().getByRole('radio', {name: 'Auto-accept edits'}))
    .toBeChecked()
  expect(main.sent).toEqual([
    {type: 'settings.update', changes: {permissionMode: 'auto-accept-edits'}},
  ])
})

describe('the Trees that use their own mode', () => {
  it('says how many, lists them with their modes, and resets them all to global', async () => {
    const trip = onMode('Trip', 'auto')
    const notes = onMode('Notes', 'full-access')
    const {main} = await renderSection({}, [trip, onMode('Plain', null), notes])

    await page.getByRole('button', {name: '2 Trees use their own mode'}).click()

    const items = page.getByRole('list', {
      name: 'Trees that use their own mode',
    })

    expect(items.getByRole('listitem').elements()).toHaveLength(2)
    await expect
      .element(items.getByRole('listitem').nth(0))
      .toHaveTextContent('Trip · Auto')
    await expect
      .element(items.getByRole('listitem').nth(1))
      .toHaveTextContent('Notes · Full access')

    await page.getByRole('button', {name: 'Reset all to global'}).click()

    await expect
      .poll(() => sentOf(main, 'trees.use-global-permission-mode'))
      .toEqual([
        {
          type: 'trees.use-global-permission-mode',
          treeIds: [trip.id, notes.id],
        },
      ])
  })

  it('says one Tree uses its own mode, and says nothing when none does', async () => {
    const {screen} = await renderSection({}, [onMode('Trip', 'auto')])

    await expect
      .element(page.getByRole('button', {name: '1 Tree uses its own mode'}))
      .toBeVisible()

    await screen.rerender(
      <SettingsProvider>
        <PermissionsSection
          trees={[onMode('Trip', null)]}
          TreeTitle={Title}
          onOpenTreePanel={() => undefined}
        />
      </SettingsProvider>
    )

    await expect
      .element(page.getByRole('button', {name: /own mode/}))
      .not.toBeInTheDocument()
  })
})

function prompt() {
  return page.getByRole('dialog')
}

async function pickGlobal(name: string) {
  await group().getByRole('radio', {name, exact: true}).click()
}

describe('the narrowing prompt', () => {
  const wide = onMode('Wide', 'full-access')
  const edits = onMode('Edits', 'auto-accept-edits')

  const everyMode = [
    wide,
    onMode('Reviewed', 'auto'),
    edits,
    onMode('Careful', 'supervised'),
    onMode('Follows', null),
  ]

  it('lists, all ticked, the Trees on Full access, Auto and Auto-accept edits when Full access narrows to Supervised, and not one on Supervised', async () => {
    const {main} = await renderSection({}, everyMode)

    await pickGlobal('Supervised')

    await expect.element(prompt()).toBeVisible()
    expect(
      prompt()
        .getByRole('checkbox')
        .elements()
        .map(box => box.getAttribute('aria-checked'))
    ).toEqual(['true', 'true', 'true'])

    for (const name of [
      'Wide · Full access',
      'Reviewed · Auto',
      'Edits · Auto-accept edits',
    ]) {
      await expect
        .element(prompt().getByRole('checkbox', {name}))
        .toBeInTheDocument()
    }

    expect(main.sent).toEqual([
      {type: 'settings.update', changes: {permissionMode: 'supervised'}},
    ])
  })

  it('switches only the ticked Trees to the global mode', async () => {
    const {main} = await renderSection({}, everyMode)

    await pickGlobal('Supervised')
    await prompt().getByRole('checkbox', {name: 'Reviewed · Auto'}).click()
    await prompt().getByRole('button', {name: 'Switch these'}).click()

    await expect.element(prompt()).not.toBeInTheDocument()
    expect(sentOf(main, 'trees.use-global-permission-mode')).toEqual([
      {
        type: 'trees.use-global-permission-mode',
        treeIds: [wide.id, edits.id],
      },
    ])
  })

  it('leaves every Tree as it was on “Keep their own modes”, or when closed, while the global change applies', async () => {
    const {main} = await renderSection({}, everyMode)

    await pickGlobal('Auto')
    await prompt().getByRole('button', {name: 'Keep their own modes'}).click()
    await expect.element(prompt()).not.toBeInTheDocument()

    await pickGlobal('Supervised')
    await expect.element(prompt()).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(prompt()).not.toBeInTheDocument()

    await expect
      .element(group().getByRole('radio', {name: 'Supervised'}))
      .toBeChecked()
    expect(main.sent).toEqual([
      {type: 'settings.update', changes: {permissionMode: 'auto'}},
      {type: 'settings.update', changes: {permissionMode: 'supervised'}},
    ])
  })

  it('shows no prompt when main refuses the narrower global mode', async () => {
    const {main} = await renderSection({}, everyMode, true)

    await pickGlobal('Supervised')

    await expect.poll(() => main.sent).toHaveLength(1)
    await expect
      .element(group().getByRole('radio', {name: 'Full access'}))
      .toBeChecked()
    await expect.element(prompt()).not.toBeInTheDocument()
  })

  it.each([
    ['supervised', 'Auto'],
    ['auto', 'Full access'],
  ] as const)(
    'shows no prompt when %s widens to %s, even with a Tree on Full access',
    async (from, to) => {
      const {main} = await renderSection({permissionMode: from}, everyMode)

      await pickGlobal(to)

      await expect.poll(() => main.sent).toHaveLength(1)
      await expect.element(prompt()).not.toBeInTheDocument()
    }
  )
})
