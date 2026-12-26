/* oxlint-disable uz/no-hardcoded-colors -- the colors of a user's Theme file, which the app never draws with directly */
import type {Theme} from '@uz/contract/theme'

import {fakeBridge, startingState} from '#modules/test-main/main'
import {
  rememberedTheme,
  rememberTheme,
  showTheme,
  ThemesProvider,
} from '#modules/theme/main'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {BUILT_IN_THEMES, hearth} from '@uz/contract/theme'
import {afterEach, expect, it} from 'vitest'
import {render} from 'vitest-browser-react'

import {FollowTheme} from './FollowTheme'
import {SettingsProvider} from './SettingsProvider'

const ocean: Theme = {
  version: 1,
  name: 'Ocean',
  dark: {background: '#0b1622', foreground: '#dce7f2', primary: '#4fa3e0'},
}

const OCEAN_ID = '7d0f6a1e-2b1c-4c4e-9a43-5f0e2c1d9b10'

function heldMain() {
  const main = fakeBridge()

  globalThis.window.uz = main

  return {
    sendSnapshot(themeId: string) {
      main.publish(
        startingState({
          settings: {...DEFAULT_SETTINGS, themeId},
          themes: [
            ...BUILT_IN_THEMES,
            {id: OCEAN_ID, builtIn: false, theme: ocean},
          ],
        })
      )
    },
  }
}

function shownBackground() {
  return document.documentElement.style.getPropertyValue('--background')
}

afterEach(() => {
  localStorage.clear()
})

it('keeps the Theme shown last until main names the chosen one, then remembers that one', async () => {
  rememberTheme(ocean)
  showTheme(rememberedTheme())
  const main = heldMain()

  await render(
    <SettingsProvider>
      <ThemesProvider>
        <FollowTheme />
      </ThemesProvider>
    </SettingsProvider>
  )

  expect(shownBackground()).toBe('#0b1622')

  main.sendSnapshot('hearth')

  await expect.poll(shownBackground).not.toBe('#0b1622')
  expect(rememberedTheme()).toEqual(hearth)
})
