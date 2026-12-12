/* oxlint-disable uz/no-hardcoded-colors -- the colors of a user's Theme file, which the app never draws with directly */
import type {Command} from '@uz/contract/commands'
import type {Settings} from '@uz/contract/settings'
import type {Theme, ThemeEntry, ThemeList, ThemeSet} from '@uz/contract/theme'

import {ThemesProvider} from '#modules/theme/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {SUMMARY_PROMPTS} from '@uz/contract/summaries'
import {describe, expect, it, onTestFinished, vi} from 'vitest'
import {render} from 'vitest-browser-react'
import {page} from 'vitest/browser'

import {fakeMain} from '../fake-main'
import {SettingsPage} from './SettingsPage'
import {SettingsProvider} from './SettingsProvider'

async function renderSettings(
  saved: Partial<Settings> = {},
  userThemes: ThemeList = []
) {
  const main = fakeMain(saved, userThemes)
  globalThis.window.uz = main

  await render(
    <SettingsProvider>
      <ThemesProvider>
        <SettingsPage
          connections={<p>The Provider cards</p>}
          systemPrompts={<p>The library</p>}
          permissions={<p>The Permission mode</p>}
          tools={<p>The Tools defaults</p>}
        />
      </ThemesProvider>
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

function themeFile(theme: Theme) {
  return new File([JSON.stringify(theme)], 'theme.json', {
    type: 'application/json',
  })
}

function themeChoices() {
  return page.getByRole('radiogroup', {name: 'Theme'})
}

function sentOf(main: {sent: Command[]}, type: Command['type']) {
  return main.sent.filter(command => command.type === type)
}

describe('Theme', () => {
  const oceanDark = {
    background: '#0b1622',
    foreground: '#dce7f2',
    primary: '#4fa3e0',
  } satisfies ThemeSet

  const oceanTheme: Theme = {version: 1, name: 'Ocean', dark: oceanDark}

  const ocean: ThemeEntry = {
    id: '0199a3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b',
    builtIn: false,
    theme: oceanTheme,
  }

  it('draws each Theme in its own colors, and saves the one picked', async () => {
    const main = await renderSettings({}, [ocean])
    const card = themeChoices().getByRole('radio', {name: 'Ocean'})

    const swatch = card
      .element()
      .closest('label')
      ?.querySelector('[aria-hidden]')

    expect(swatch && getComputedStyle(swatch).backgroundColor).toBe(
      'rgb(11, 22, 34)'
    )
    await expect
      .element(themeChoices().getByRole('radio', {name: 'Hearth'}))
      .toBeChecked()

    await card.click()

    await expect.element(card).toBeChecked()
    expect(main.sent).toEqual([
      {type: 'settings.update', changes: {themeId: ocean.id}},
    ])
  })

  it('draws the other Themes in the chosen Mode while a Theme with one set is shown', async () => {
    const matchMedia = globalThis.matchMedia.bind(globalThis)

    const spy = vi.spyOn(globalThis, 'matchMedia').mockImplementation(query =>
      query === '(prefers-color-scheme: dark)'
        ? fromPartial<MediaQueryList>({
            matches: true,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          })
        : matchMedia(query)
    )

    onTestFinished(() => spy.mockRestore())

    await renderSettings({themeId: ocean.id, themeMode: 'light'}, [ocean])

    const swatch = themeChoices()
      .getByRole('radio', {name: 'Hearth'})
      .element()
      .closest('label')
      ?.querySelector('[aria-hidden]')

    expect(swatch && getComputedStyle(swatch).backgroundColor).toBe(
      'rgb(250, 248, 245)'
    )
  })

  it('disables Mode for a Theme with one set, saying which', async () => {
    await renderSettings({themeId: ocean.id}, [ocean])

    const mode = page.getByRole('radiogroup', {name: 'Mode'})

    await expect
      .element(mode.getByRole('radio', {name: 'Light'}))
      .toBeDisabled()
    await expect
      .element(mode)
      .toHaveAccessibleDescription('This theme has a dark version only.')
  })

  it('deletes one of your Themes once you confirm, and offers no Delete for a built-in one', async () => {
    const main = await renderSettings({themeId: ocean.id}, [ocean])

    await expect
      .element(page.getByRole('button', {name: 'Export Hearth'}))
      .toBeVisible()
    expect(page.getByRole('button', {name: 'Delete Hearth'}).query()).toBeNull()

    await page.getByRole('button', {name: 'Delete Ocean'}).click()

    await expect
      .element(page.getByRole('alertdialog'))
      .toHaveAccessibleDescription(
        '“Ocean” leaves the list. Export it first to keep a copy. The app goes back to Hearth.'
      )
    expect(main.sent).toEqual([])

    await page.getByRole('button', {name: 'Delete', exact: true}).click()

    await expect
      .element(themeChoices().getByRole('radio', {name: 'Ocean'}))
      .not.toBeInTheDocument()
    expect(main.sent).toEqual([{type: 'theme.delete', id: ocean.id}])
  })

  it('imports a picked Theme file, selects it and says so, then replaces it when dropped again', async () => {
    const main = await renderSettings()

    await page.getByLabelText('Theme file').upload(themeFile(oceanTheme))

    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Imported Ocean')
    await expect
      .element(themeChoices().getByRole('radio', {name: 'Ocean'}))
      .toBeChecked()
    expect(sentOf(main, 'theme.import')).toEqual([
      {type: 'theme.import', theme: oceanTheme},
    ])

    const edited = {...oceanTheme, dark: {...oceanDark, card: '#123456'}}
    const data = new DataTransfer()
    data.items.add(themeFile(edited))
    themeChoices()
      .element()
      .dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: data,
          bubbles: true,
          cancelable: true,
        })
      )

    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Replaced Ocean')
    expect(sentOf(main, 'theme.import')).toEqual([
      {type: 'theme.import', theme: oceanTheme},
      {type: 'theme.import', theme: edited},
    ])
  })

  it('shows why a file isn’t a Theme it can use, and imports nothing', async () => {
    const main = await renderSettings()

    await page.getByLabelText('Theme file').upload(
      themeFile({
        ...oceanTheme,
        dark: {...oceanDark, shiki: 'rose-pine-mon'},
      })
    )

    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        'The dark set’s “shiki” names a code theme the app doesn’t have: rose-pine-mon. Check its spelling, or leave “shiki” out to use the app’s own code colors.'
      )
    expect(sentOf(main, 'theme.import')).toEqual([])
  })

  it('shows main’s words when it refuses an import', async () => {
    await renderSettings()

    await page
      .getByLabelText('Theme file')
      .upload(themeFile({...oceanTheme, name: 'Hearth'}))

    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        'Hearth is the name of a built-in theme. Give yours another name in the file, then import it again.'
      )
  })

  it('exports any Theme, a built-in one too', async () => {
    const main = await renderSettings({}, [ocean])

    await page.getByRole('button', {name: 'Export Hearth'}).click()
    await page.getByRole('button', {name: 'Export Ocean'}).click()

    await expect
      .poll(() => sentOf(main, 'theme.export'))
      .toEqual([
        {type: 'theme.export', id: 'hearth'},
        {type: 'theme.export', id: ocean.id},
      ])
  })
})
