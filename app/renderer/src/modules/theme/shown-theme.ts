import type {ShownTheme} from './resolve'
import type {ResolvedThemeMode, Theme} from '@uz/contract/theme'

import {Store, useSelector} from '@tanstack/react-store'
import {hearth} from '@uz/contract/theme'
import {useSyncExternalStore} from 'react'

import {fontStack, resolveTheme} from './resolve'

const QUERY = '(prefers-color-scheme: dark)'

/** The Theme the window shows, for what reads finished colors (Mermaid, code). */
const shownTheme = new Store<ShownTheme>(resolveTheme(hearth, 'light'))

export function useShownTheme(): ShownTheme {
  return useSelector(shownTheme, state => state)
}

function apply(shown: ShownTheme, root: HTMLElement) {
  for (const [token, value] of Object.entries(shown.tokens)) {
    if (token !== 'shiki') root.style.setProperty(`--${token}`, value)
  }

  root.style.setProperty('--font', fontStack(shown.tokens.font))
  root.dataset.mode = shown.set
  root.style.colorScheme = shown.set
  shownTheme.setState(() => shown)
}

function systemMode(window: Window): ResolvedThemeMode {
  return window.matchMedia(QUERY).matches ? 'dark' : 'light'
}

function subscribe(onChange: () => void) {
  const media = globalThis.matchMedia(QUERY)
  media.addEventListener('change', onChange)

  return () => media.removeEventListener('change', onChange)
}

/** The mode main points `prefers-color-scheme` at. */
export function useSystemMode(): ResolvedThemeMode {
  return useSyncExternalStore(subscribe, () => systemMode(globalThis.window))
}

/** Shows `theme` once, for the mode main points `prefers-color-scheme` at. */
export function showTheme(theme: Theme, window: Window = globalThis.window) {
  apply(
    resolveTheme(theme, systemMode(window)),
    window.document.documentElement
  )
}

/**
 * Shows `theme` and follows `prefers-color-scheme`, which main points at the
 * mode Setting.
 */
export function followColorScheme(
  theme: Theme = hearth,
  window: Window = globalThis.window
) {
  const query = window.matchMedia(QUERY)

  function show() {
    showTheme(theme, window)
  }

  show()
  query.addEventListener('change', show)

  return () => query.removeEventListener('change', show)
}
