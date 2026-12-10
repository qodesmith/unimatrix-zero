import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderStatus} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'

import {ConnectionsProvider} from '#modules/connections/main'
import {SettingsProvider} from '#modules/settings/main'
import {CAPABILITIES} from '#modules/test-providers/main'
import {describe, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page, userEvent} from 'vitest/browser'

import {fakeMain, savedTree} from '../fake-main'
import {MODES} from '../modes'
import {PermissionsSection} from './PermissionsSection'

async function renderSection(
  saved: Partial<Settings> = {},
  trees: readonly Tree[] = [],
  refusesSettings = false,
  providers: ProviderStatus[] = []
) {
  const main = fakeMain({settings: saved, refusesSettings, providers})
  globalThis.window.uz = main

  const screen = await render(
    <SettingsProvider>
      <ConnectionsProvider>
        <PermissionsSection
          trees={trees}
          TreeTitle={Title}
          onOpenTreePanel={() => undefined}
        />
      </ConnectionsProvider>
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
        <ConnectionsProvider>
          <PermissionsSection
            trees={[onMode('Trip', null)]}
            TreeTitle={Title}
            onOpenTreePanel={() => undefined}
          />
        </ConnectionsProvider>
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

function line() {
  return page.getByRole('alert')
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

  it('shows no prompt when supervised widens to Auto, even with a Tree on Full access', async () => {
    const {main} = await renderSection(
      {permissionMode: 'supervised'},
      everyMode
    )

    await pickGlobal('Auto')

    await expect.poll(() => main.sent).toHaveLength(1)
    await expect.element(prompt()).not.toBeInTheDocument()
  })
})

describe('where the Sandbox can’t run', () => {
  const NO_SANDBOX: ProviderStatus[] = [
    {
      provider: 'claude',
      status: 'ready',
      account: null,
      capabilities: CAPABILITIES.claude,
      sandbox: {available: false, reason: 'not-on-this-platform'},
    },
    {
      provider: 'chatgpt',
      status: 'ready',
      account: null,
      capabilities: CAPABILITIES.chatgpt,
      sandbox: {available: true},
    },
  ]

  const LINE =
    'On this computer, Claude’s commands aren’t kept to the Tree’s files and off the internet.'

  it('tells the user once, on picking a mode that uses the Sandbox, what commands can reach and what still asks, and keeps a line beside the mode while it’s picked', async () => {
    const {main} = await renderSection({}, [], false, NO_SANDBOX)

    await expect.element(line()).not.toBeInTheDocument()

    await pickGlobal('Supervised')

    await expect
      .element(prompt())
      .toHaveAccessibleName('Commands can reach more on this computer')
    await expect
      .element(prompt())
      .toHaveAccessibleDescription(
        `${LINE} Under Supervised, you’re still asked before a command runs, unless it only reads.`
      )
    expect(sentOf(main, 'settings.update')).toContainEqual({
      type: 'settings.update',
      changes: {sandboxNoticeShownFor: ['claude']},
    })

    await prompt().getByRole('button', {name: 'Got it'}).click()
    await expect.element(prompt()).not.toBeInTheDocument()
    await expect.element(line()).toHaveTextContent(LINE)

    await pickGlobal('Auto')
    await expect.element(line()).toBeVisible()
    await expect.element(prompt()).not.toBeInTheDocument()

    await pickGlobal('Full access')
    await expect.element(line()).not.toBeInTheDocument()
  })

  it('tells the user of a Provider whose Sandbox can’t run once for that Provider, though another’s notice already showed', async () => {
    const both = NO_SANDBOX.map(status =>
      status.provider === 'chatgpt'
        ? {
            ...status,
            sandbox: {available: false, reason: 'update-windows'} as const,
          }
        : status
    )

    const {main} = await renderSection(
      {sandboxNoticeShownFor: ['claude']},
      [],
      false,
      both
    )

    await pickGlobal('Supervised')

    await expect
      .element(prompt())
      .toHaveAccessibleDescription(
        'On this computer, ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Update Windows, and ChatGPT’s will be. Under Supervised, you’re still asked before a command runs, unless it only reads.'
      )
    expect(sentOf(main, 'settings.update')).toContainEqual({
      type: 'settings.update',
      changes: {sandboxNoticeShownFor: ['claude', 'chatgpt']},
    })

    await prompt().getByRole('button', {name: 'Got it'}).click()
    await expect
      .element(line())
      .toHaveTextContent(
        'On this computer, Claude’s and ChatGPT’s commands aren’t kept to the Tree’s files and off the internet. Update Windows, and ChatGPT’s will be.'
      )
  })

  it('tells nothing where every Provider’s Sandbox runs', async () => {
    const running = NO_SANDBOX.map(status => ({
      ...status,
      sandbox: {available: true} as const,
    }))

    const {main} = await renderSection({}, [], false, running)

    await pickGlobal('Supervised')

    // Saved, so the notice would have been asked for by now.
    await expect
      .element(group().getByRole('radio', {name: 'Supervised'}))
      .toBeChecked()
    expect(main.sent).toEqual([
      {type: 'settings.update', changes: {permissionMode: 'supervised'}},
    ])
    await expect.element(prompt()).not.toBeInTheDocument()
    await expect.element(line()).not.toBeInTheDocument()
  })

  it('shows the notice before the narrowing prompt, which follows once it closes', async () => {
    await renderSection({}, [onMode('Wide', 'full-access')], false, NO_SANDBOX)

    await pickGlobal('Supervised')
    await expect
      .element(prompt())
      .toHaveAccessibleName('Commands can reach more on this computer')

    await prompt().getByRole('button', {name: 'Got it'}).click()

    await expect
      .element(prompt())
      .toHaveAccessibleName('Switch these Trees to Supervised too?')
  })
})
