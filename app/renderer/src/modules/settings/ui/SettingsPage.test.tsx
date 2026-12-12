import type {Settings} from '@uz/contract/settings'

import {SUMMARY_PROMPTS} from '@uz/contract/summaries'
import {expect, it} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain} from '../fake-main'
import {SettingsPage} from './SettingsPage'
import {SettingsProvider} from './SettingsProvider'

async function renderSettings(saved: Partial<Settings> = {}) {
  const main = fakeMain(saved)
  globalThis.window.uz = main

  await render(
    <SettingsProvider>
      <SettingsPage
        connections={<p>The Provider cards</p>}
        systemPrompts={<p>The library</p>}
        permissions={<p>The Permission mode</p>}
        tools={<p>The Tools defaults</p>}
      />
    </SettingsProvider>
  )

  return main
}

function openFilesAs() {
  return page.getByRole('radiogroup', {name: 'Open files as'})
}

function sections() {
  return page.getByRole('navigation', {name: 'Settings sections'})
}

it('opens on Appearance, showing the saved values', async () => {
  await renderSettings({
    themeMode: 'dark',
    canvasOrientation: 'horizontal',
    contextSizeMeter: false,
    limitTurnHeight: false,
    openFilesAs: 'preview',
  })

  await expect
    .element(page.getByRole('heading', {name: 'Appearance'}))
    .toBeVisible()
  await expect.element(page.getByRole('radio', {name: 'Dark'})).toBeChecked()
  await expect
    .element(page.getByRole('radio', {name: 'Horizontal'}))
    .toBeChecked()
  await expect
    .element(page.getByRole('switch', {name: /Context size meter/}))
    .not.toBeChecked()
  await expect
    .element(page.getByRole('switch', {name: /Limit height/}))
    .not.toBeChecked()
  await expect
    .element(openFilesAs().getByRole('radio', {name: 'Preview'}))
    .toBeChecked()
})

it('saves each Appearance Setting as it is changed, and shows the change', async () => {
  const main = await renderSettings()

  await page.getByRole('radio', {name: 'Light'}).click()
  await page.getByRole('radio', {name: 'Horizontal'}).click()
  await page.getByRole('switch', {name: /Context size meter/}).click()
  await page.getByRole('switch', {name: /Limit height/}).click()
  await openFilesAs().getByRole('radio', {name: 'Preview'}).click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {type: 'settings.update', changes: {themeMode: 'light'}},
      {type: 'settings.update', changes: {canvasOrientation: 'horizontal'}},
      {type: 'settings.update', changes: {contextSizeMeter: false}},
      {type: 'settings.update', changes: {limitTurnHeight: false}},
      {type: 'settings.update', changes: {openFilesAs: 'preview'}},
    ])
  await expect.element(page.getByRole('radio', {name: 'Light'})).toBeChecked()
})

it('shows the saved font size, saves a picked one, and resets it to 16px', async () => {
  const main = await renderSettings({fontSize: 20})
  const fontSize = page.getByRole('radiogroup', {name: 'Font size'})
  const reset = page.getByRole('button', {name: 'Reset'})

  await expect
    .element(fontSize.getByRole('radio', {name: '20px'}))
    .toBeChecked()

  await fontSize.getByRole('radio', {name: '14px'}).click()
  await expect
    .element(fontSize.getByRole('radio', {name: '14px'}))
    .toBeChecked()
  await reset.click()

  await expect
    .element(fontSize.getByRole('radio', {name: '16px'}))
    .toBeChecked()
  await expect.element(reset).toBeDisabled()
  expect(main.sent).toEqual([
    {type: 'settings.update', changes: {fontSize: 14}},
    {type: 'settings.update', changes: {fontSize: 16}},
  ])
})

it('shows and saves the send key and the re-read note from Chat', async () => {
  const main = await renderSettings({sendKey: 'mod-enter', reReadNote: false})

  await sections().getByRole('button', {name: 'Chat'}).click()
  await expect
    .element(
      page.getByRole('radio', {
        name: 'Enter adds a new line · ⌘/Ctrl+Enter sends',
      })
    )
    .toBeChecked()
  await expect
    .element(page.getByRole('switch', {name: /Re-read note/}))
    .not.toBeChecked()

  await page
    .getByRole('radio', {name: 'Enter sends · Shift+Enter adds a new line'})
    .click()
  await page.getByRole('switch', {name: /Re-read note/}).click()

  await expect
    .poll(() => main.sent)
    .toEqual([
      {type: 'settings.update', changes: {sendKey: 'enter'}},
      {type: 'settings.update', changes: {reReadNote: true}},
    ])
})

it('has Esc stop a Reply by default, and saves turning it off from Chat', async () => {
  const main = await renderSettings()
  const escStops = page.getByRole('switch', {name: /Esc stops a Reply/})

  await sections().getByRole('button', {name: 'Chat'}).click()
  await expect.element(escStops).toBeChecked()

  await escStops.click()

  await expect
    .poll(() => main.sent)
    .toEqual([{type: 'settings.update', changes: {escStopsReply: false}}])
  await expect.element(escStops).not.toBeChecked()
})

it('edits the Summary prompts in Chat from the default, saving the change and resetting it to the default', async () => {
  const main = await renderSettings({treeSummaryPrompt: 'Summarize briefly.'})
  await sections().getByRole('button', {name: 'Chat'}).click()

  const group = page.getByRole('group', {name: 'Summary prompts'})
  const thread = group.getByRole('textbox', {name: 'Thread summary'})
  const tree = group.getByRole('textbox', {name: 'Tree summary'})
  const saves = group.getByRole('button', {name: 'Save'})
  const resets = group.getByRole('button', {name: 'Reset to default'})
  const [threadSave, treeSave] = [saves.first(), saves.last()]
  const [threadReset, treeReset] = [resets.first(), resets.last()]

  await expect
    .element(group)
    .toHaveAccessibleDescription('Every Summary made from now on.')
  await expect.element(thread).toHaveValue(SUMMARY_PROMPTS.thread)
  await expect.element(tree).toHaveValue('Summarize briefly.')
  await expect.element(threadSave).toBeDisabled()
  await expect.element(threadReset).toBeDisabled()

  await thread.fill('Summarize in three bullets.')
  await threadSave.click()
  await expect.element(threadReset).toBeEnabled()
  await expect.element(threadSave).toBeDisabled()

  await treeReset.click()
  await expect.element(tree).toHaveValue(SUMMARY_PROMPTS.tree)
  await expect.element(treeReset).toBeDisabled()
  await expect.element(treeSave).toBeDisabled()

  expect(main.sent).toEqual([
    {
      type: 'settings.update',
      changes: {threadSummaryPrompt: 'Summarize in three bullets.'},
    },
    {type: 'settings.update', changes: {treeSummaryPrompt: null}},
  ])
})
