/* oxlint-disable uz/no-hardcoded-colors -- the colors of a user's Theme file, which the app never draws with directly */
import type {AppEvent} from '@uz/contract/events'
import type {Theme} from '@uz/contract/theme'

import {
  ThemesProvider,
  rememberTheme,
  rememberedTheme,
  showTheme,
} from '#modules/theme/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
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

/** Holds main's snapshot until the test sends it. */
function heldMain() {
  const listeners = new Set<(event: AppEvent) => void>()

  globalThis.window.uz = {
    send: async () => {
      throw new Error('Not faked')
    },
    subscribe: listener => {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async () => {
      throw new Error('Not faked')
    },
  }

  return {
    sendSnapshot(themeId: string) {
      for (const listener of listeners) {
        listener({
          type: 'SNAPSHOT',
          app: {version: '0.0.0'},
          replies: [],
          approvals: [],
          adminAsks: [],
          providers: [],
          models: {claude: [], chatgpt: []},
          usage: {claude: null, chatgpt: null},
          lastModel: null,
          signIn: null,
          settings: {...DEFAULT_SETTINGS, themeId},
          systemPrompts: {entries: [...PRESETS]},
          mcpServers: {entries: []},
          mcpServerStatus: [],
          missingPrograms: [],
          skills: {folders: [], plugins: []},
          disk: {level: 'ok'},
          crash: null,
          layout: DEFAULT_LAYOUT,
          themes: [
            ...BUILT_IN_THEMES,
            {id: OCEAN_ID, builtIn: false, theme: ocean},
          ],
        })
      }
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
