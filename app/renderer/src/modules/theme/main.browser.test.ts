import type {ResolvedThemeMode} from '@uz/contract/theme'

import {fromPartial} from '@total-typescript/shoehorn'
import {hearth} from '@uz/contract/theme'
import {expect, it} from 'vitest'

import {followColorScheme} from './main'

function fakeWindow(prefersDark: boolean) {
  const root = document.createElement('html')
  const listeners = new Set<() => void>()

  const query = {
    matches: prefersDark,
    addEventListener: (_type: string, listener: () => void) =>
      listeners.add(listener),
  }

  const window = fromPartial<Window>({
    matchMedia: () => fromPartial<MediaQueryList>(query),
    document: {documentElement: root},
  })

  return {
    window,
    root,
    switchTo(mode: ResolvedThemeMode) {
      query.matches = mode === 'dark'

      for (const listener of listeners) listener()
    },
  }
}

it('applies the accent of the mode the system prefers', () => {
  const {window, root} = fakeWindow(true)
  followColorScheme(undefined, window)
  expect(root.style.getPropertyValue('--primary')).toBe(hearth.dark.primary)
  expect(root.dataset.mode).toBe('dark')
})

it('follows the system when it switches mode, the browser’s own controls included', () => {
  const {window, root, switchTo} = fakeWindow(true)
  followColorScheme(undefined, window)
  expect(root.style.colorScheme).toBe('dark')
  switchTo('light')
  expect(root.style.getPropertyValue('--primary')).toBe(hearth.light.primary)
  expect(root.dataset.mode).toBe('light')
  expect(root.style.colorScheme).toBe('light')
})

it('shows a dark-only Theme dark on a light system, its font ahead of the app’s fallbacks', () => {
  const {window, root} = fakeWindow(false)
  followColorScheme(
    {
      version: 1,
      name: 'Ocean',
      dark: {
        background: '#0b1622',
        foreground: '#dce7f2',
        primary: '#4fa3e0',
        font: "'Fira Sans'",
      },
    },
    window
  )
  expect(root.style.getPropertyValue('--background')).toBe('#0b1622')
  expect(root.dataset.mode).toBe('dark')
  expect(root.style.colorScheme).toBe('dark')
  expect(root.style.getPropertyValue('--font')).toBe(
    "'Fira Sans', ui-sans-serif, system-ui, sans-serif"
  )
})
