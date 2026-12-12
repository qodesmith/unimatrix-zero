import type {Theme, ThemeSet} from '@uz/contract/theme'

import {ThemeSetSchema, hearth} from '@uz/contract/theme'
import {describe, expect, it} from 'vitest'

import {resolveTheme} from './resolve'

const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/u

const oceanDark = {
  background: '#0b1622',
  foreground: '#dce7f2',
  primary: '#4fa3e0',
} satisfies ThemeSet

const ocean: Theme = {version: 1, name: 'Ocean', dark: oceanDark}

const paper: Theme = {
  version: 1,
  name: 'Paper',
  light: {background: '#ffffff', foreground: '#111111', primary: '#2255cc'},
  dark: {background: '#101010', foreground: '#eeeeee', primary: '#6699ff'},
}

function onPrimary(primary: string) {
  return resolveTheme(
    {
      version: 1,
      name: 'Test',
      dark: {background: '#101010', foreground: '#f0f0f0', primary},
    },
    'dark'
  ).tokens['primary-foreground']
}

function channels(hex: string) {
  return [1, 3, 5].map(start =>
    Number.parseInt(hex.slice(start, start + 2), 16)
  )
}

describe('resolveTheme', () => {
  it('keeps a color the Theme gives, one that copies another too', () => {
    const theme: Theme = {
      ...ocean,
      dark: {...oceanDark, card: '#123456', ring: '#abc'},
    }

    const {tokens} = resolveTheme(theme, 'dark')

    expect(tokens.card).toBe('#123456')
    expect(tokens.ring).toBe('#abc')
  })

  it('reads a short hex color as its long form', () => {
    const short = resolveTheme(
      {
        version: 1,
        name: 'Short',
        light: {background: '#fff', foreground: '#000', primary: '#f00c'},
      },
      'light'
    ).tokens

    const long = resolveTheme(
      {
        version: 1,
        name: 'Long',
        light: {
          background: '#ffffff',
          foreground: '#000000',
          primary: '#ff0000cc',
        },
      },
      'light'
    ).tokens

    expect(short.prompt).toBe(long.prompt)
    expect(short.border).toBe(long.border)
    expect(short['prompt-foreground']).toBe(long['prompt-foreground'])
  })

  it('blends a missing color from the Theme’s own three, not Hearth’s', () => {
    const {tokens} = resolveTheme(ocean, 'dark')

    const card = channels(tokens.card)
    const background = channels(oceanDark.background)
    const foreground = channels(oceanDark.foreground)

    // A small step from Ocean's background toward its foreground.
    for (const [index, channel] of card.entries()) {
      const from = background[index] ?? 0
      const to = foreground[index] ?? 0

      expect(channel).toBeGreaterThan(from)
      expect(channel).toBeLessThan(from + (to - from) / 4)
    }

    expect(tokens.ring).toBe('#4fa3e0')
  })

  it('puts muted text partway between background and foreground', () => {
    for (const channel of channels(
      resolveTheme(paper, 'light').tokens['muted-foreground']
    )) {
      expect(channel).toBeGreaterThan(0x30)
      expect(channel).toBeLessThan(0xb0)
    }
  })

  it('writes primary-foreground in whichever of background and foreground reads on primary', () => {
    expect(onPrimary('#ffe066')).toBe('#101010')
    expect(onPrimary('#1a237e')).toBe('#f0f0f0')
  })

  it('draws borders as a see-through tint of the foreground', () => {
    expect(resolveTheme(ocean, 'dark').tokens.border).toMatch(
      /^#dce7f2[\da-f]{2}$/u
    )
  })

  it('shows a dark-only Theme’s dark set in light mode, with Hearth’s dark radius, font and code theme', () => {
    const shown = resolveTheme(ocean, 'light')

    expect(shown.set).toBe('dark')
    expect(shown.tokens.background).toBe('#0b1622')
    expect(shown.tokens.shiki).toBe(hearth.dark.shiki)
    expect(shown.tokens.radius).toBe(hearth.dark.radius)
    expect(shown.tokens.font).toBe(hearth.dark.font)
  })

  it('shows the set of the mode on screen when the Theme has both', () => {
    expect(resolveTheme(paper, 'light').tokens.background).toBe('#ffffff')
    expect(resolveTheme(paper, 'dark').tokens.background).toBe('#101010')
    expect(resolveTheme(paper, 'light').tokens.shiki).toBe(hearth.light.shiki)
  })

  it('blends every missing color to a hex color', () => {
    const {tokens} = resolveTheme(ocean, 'dark')
    const own = Object.keys(oceanDark)

    const blended = ThemeSetSchema.keyof().options.filter(
      key => !['radius', 'font', 'shiki', ...own].includes(key)
    )

    expect(blended).toHaveLength(32)

    for (const key of blended) {
      expect.soft(tokens[key]).toMatch(HEX)
    }
  })
})
