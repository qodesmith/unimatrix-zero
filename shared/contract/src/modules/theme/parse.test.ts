import type {ThemeUpgrade} from './parse'

import {describe, expect, it} from 'vitest'

import {BUILT_IN_THEMES} from './hearth'
import {parseThemeFile, upgradeTheme} from './parse'

const ocean = {
  background: '#0b1622',
  foreground: '#dce7f2',
  primary: '#4fa3e0',
}

/** Loose on purpose: the cases write files the schema refuses. */
type Json = string | number | undefined | Json[] | {[key: string]: Json}

function file(theme: Json) {
  return JSON.stringify(theme)
}

describe('parseThemeFile', () => {
  it('reads a dark-only Theme of the three required colors', () => {
    expect(
      parseThemeFile(file({version: 1, name: 'Ocean', dark: ocean}))
    ).toEqual({ok: true, value: {version: 1, name: 'Ocean', dark: ocean}})
  })

  it.each(BUILT_IN_THEMES)(
    'reads the built-in Theme $theme.name back unchanged',
    ({theme}) => {
      expect(parseThemeFile(JSON.stringify(theme))).toEqual({
        ok: true,
        value: theme,
      })
    }
  )

  it('drops keys it does not know instead of refusing the file', () => {
    const parsed = parseThemeFile(
      file({
        version: 1,
        name: 'Ocean',
        author: 'Sam',
        dark: {...ocean, spacing: '2rem'},
      })
    )

    expect(parsed).toEqual({
      ok: true,
      value: {version: 1, name: 'Ocean', dark: ocean},
    })
  })

  it.each([
    [
      'text that is not JSON',
      '{"version": 1,',
      'This file isn’t a theme. It isn’t valid JSON.',
    ],
    [
      'JSON that is not a Theme',
      '[1, 2]',
      'This file isn’t a theme. It has no version number.',
    ],
    ...[0, 1.5, '1'].map(version => [
      `a version of ${JSON.stringify(version)}`,
      file({version, name: 'Ocean', dark: ocean}),
      'The theme’s “version” isn’t a version number. Theme files use 1.',
    ]),
    [
      'a Theme from a newer app',
      file({version: 2, name: 'Ocean', dark: ocean}),
      'This theme was made for a newer version of Unimatrix Zero. Update the app to use it.',
    ],
    [
      'a Theme with no set',
      file({version: 1, name: 'Ocean'}),
      'A theme needs a light set, a dark set, or both.',
    ],
    [
      'a Theme with no name',
      file({version: 1, dark: ocean}),
      'The theme needs a “name”.',
    ],
    [
      'a name that is not text',
      file({version: 1, name: 5, dark: ocean}),
      'The theme’s “name” must be text of 1 to 60 characters.',
    ],
    [
      'a set missing a required color',
      file({version: 1, name: 'Ocean', dark: {...ocean, primary: undefined}}),
      'The dark set needs a “primary” color.',
    ],
    [
      'a required color that is not text',
      file({version: 1, name: 'Ocean', dark: {...ocean, primary: 5}}),
      'The dark set’s “primary” isn’t a color. Colors look like #1c1916.',
    ],
    [
      'a set that is not an object',
      file({version: 1, name: 'Ocean', light: 'blue'}),
      'The light set isn’t a list of tokens.',
    ],
    [
      'a color written as CSS',
      file({version: 1, name: 'Ocean', dark: {...ocean, card: 'url(data:x)'}}),
      'The dark set’s “card” isn’t a color. Colors look like #1c1916.',
    ],
    [
      'a radius past the largest',
      file({version: 1, name: 'Ocean', dark: {...ocean, radius: '3rem'}}),
      'The dark set’s “radius” isn’t a size. Sizes look like 0.75rem or 12px, up to 2rem or 32px.',
    ],
    [
      'a radius in a unit other than rem or px',
      file({version: 1, name: 'Ocean', dark: {...ocean, radius: '1em'}}),
      'The dark set’s “radius” isn’t a size. Sizes look like 0.75rem or 12px, up to 2rem or 32px.',
    ],
    [
      'a font that smuggles in a declaration',
      file({
        version: 1,
        name: 'Ocean',
        dark: {...ocean, font: 'Inter; color: red'},
      }),
      'The dark set’s “font” isn’t a list of font names. Fonts look like "Inter", sans-serif.',
    ],
    [
      'a font that is a CSS keyword',
      file({
        version: 1,
        name: 'Ocean',
        dark: {...ocean, font: 'Inter, Inherit'},
      }),
      'The dark set’s “font” isn’t a list of font names. Fonts look like "Inter", sans-serif.',
    ],
  ])('refuses %s in plain words', (_, text, error) => {
    expect(parseThemeFile(text)).toEqual({ok: false, error})
  })

  it.each([['#abc'], ['#aabbcc'], ['#aabbcc80']])(
    'takes the hex color %s',
    card => {
      expect(
        parseThemeFile(
          file({version: 1, name: 'Ocean', dark: {...ocean, card}})
        ).ok
      ).toBe(true)
    }
  )

  it('takes a radius at the largest in px', () => {
    expect(
      parseThemeFile(
        file({version: 1, name: 'Ocean', dark: {...ocean, radius: '32px'}})
      ).ok
    ).toBe(true)
  })

  it('takes a list of quoted and bare font names', () => {
    expect(
      parseThemeFile(
        file({
          version: 1,
          name: 'Ocean',
          dark: {...ocean, font: `'Fira Sans', "Noto Sans", sans-serif`},
        })
      ).ok
    ).toBe(true)
  })

  it('refuses a code theme Shiki does not ship, naming it', () => {
    const text = file({
      version: 1,
      name: 'Ocean',
      light: {...ocean, shiki: 'github-light'},
      dark: {...ocean, shiki: 'rose-pine-mon'},
    })

    expect(
      parseThemeFile(text, {isShikiTheme: name => name === 'github-light'})
    ).toEqual({
      ok: false,
      error:
        'The dark set’s “shiki” names a code theme the app doesn’t have: rose-pine-mon. Check its spelling, or leave “shiki” out to use the app’s own code colors.',
    })
  })
})

describe('upgradeTheme', () => {
  const upgrades: ThemeUpgrade[] = [
    older => ({...older, version: 2, steps: '1→2'}),
    older => ({...older, version: 3, steps: `${String(older.steps)} 2→3`}),
  ]

  it('runs every step from the stored version to the current one', () => {
    expect(upgradeTheme({version: 1}, upgrades)).toEqual({
      ok: true,
      value: {version: 3, steps: '1→2 2→3'},
    })
  })

  it('skips the steps a newer Theme is already past', () => {
    expect(upgradeTheme({version: 2, steps: 'saved at 2'}, upgrades)).toEqual({
      ok: true,
      value: {version: 3, steps: 'saved at 2 2→3'},
    })
  })
})
