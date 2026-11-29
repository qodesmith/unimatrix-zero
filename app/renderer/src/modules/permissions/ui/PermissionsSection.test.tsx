import type {Settings} from '@uz/contract/settings'

import {SettingsProvider} from '#modules/settings/main'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain} from '../fake-main'
import {MODES} from '../modes'
import {PermissionsSection} from './PermissionsSection'

async function renderSection(saved: Partial<Settings> = {}) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <SettingsProvider>
      <PermissionsSection />
    </SettingsProvider>
  )

  return main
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
  const main = await renderSection({permissionMode: 'auto'})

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
