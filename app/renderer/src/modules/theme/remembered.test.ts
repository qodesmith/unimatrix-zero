import type {Theme} from '@uz/contract/theme'

import {hearth} from '@uz/contract/theme'
import {expect, it} from 'vitest'

import {rememberTheme, rememberedTheme} from './remembered'

const ocean: Theme = {
  version: 1,
  name: 'Ocean',
  dark: {background: '#0b1622', foreground: '#dce7f2', primary: '#4fa3e0'},
}

function memory() {
  const items = new Map<string, string>()

  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

it('remembers the Theme shown last', () => {
  const storage = memory()
  rememberTheme(ocean, storage)

  expect(rememberedTheme(storage)).toEqual(ocean)
})

it('falls back to Hearth on a first launch', () => {
  expect(rememberedTheme(memory())).toBe(hearth)
})

it('falls back to Hearth when the remembered copy no longer reads as a Theme', () => {
  const storage = memory()
  rememberTheme(ocean, storage)

  for (const key of storage.items.keys()) storage.items.set(key, '{"version":')

  expect(rememberedTheme(storage)).toBe(hearth)
})
