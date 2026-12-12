/* oxlint-disable uz/no-hardcoded-colors -- the colors of a user's Theme file, which the app never draws with directly */
import type {Theme} from '@uz/contract/theme'
import type {DiagramPlugin} from 'streamdown'

import {resolveTheme} from '#modules/theme/main'
import {hearth} from '@uz/contract/theme'
import {describe, expect, it, vi} from 'vitest'

import {mermaidConfig, pluginsFor, themedMermaid} from './plugins'

const required = {
  background: '#0b1622',
  foreground: '#dce7f2',
  primary: '#4fa3e0',
}

function theme(sets: Pick<Theme, 'light' | 'dark'>): Theme {
  return {version: 1, name: 'Ocean', ...sets}
}

describe('pluginsFor', () => {
  it('highlights code in the Theme’s own code themes', () => {
    const plugins = pluginsFor(
      theme({
        light: {...required, shiki: 'min-light'},
        dark: {...required, shiki: 'nord'},
      })
    )

    expect(plugins.code?.getThemes()).toEqual(['min-light', 'nord'])
  })

  it('takes Hearth’s code theme for a name Shiki doesn’t ship, instead of throwing', () => {
    const plugins = pluginsFor(
      theme({dark: {...required, shiki: 'rose-pine-mon'}})
    )

    expect(plugins.code?.getThemes()).toEqual([
      hearth.dark.shiki,
      hearth.dark.shiki,
    ])
  })
})

describe('mermaidConfig', () => {
  it('colors a diagram from the shown Theme, see-through colors laid on its background', () => {
    const shown = resolveTheme(
      theme({
        dark: {
          background: '#000000',
          foreground: '#ffffff',
          primary: '#4fa3e0',
          card: '#123456',
          'muted-foreground': '#ffffff80',
          prompt: '#224466',
          font: "'Fira Sans'",
        },
      }),
      'light'
    )

    expect(mermaidConfig(shown)).toEqual({
      securityLevel: 'strict',
      theme: 'base',
      fontFamily: "'Fira Sans', ui-sans-serif, system-ui, sans-serif",
      themeVariables: expect.objectContaining({
        darkMode: true,
        fontFamily: "'Fira Sans', ui-sans-serif, system-ui, sans-serif",
        background: '#000000',
        textColor: '#ffffff',
        primaryColor: '#123456',
        primaryBorderColor: '#4fa3e0',
        lineColor: '#808080',
        noteBkgColor: '#224466',
      }),
    })
  })
})

function fakeCreate() {
  return vi.fn<() => DiagramPlugin>(() => ({
    name: 'mermaid',
    type: 'diagram',
    language: 'mermaid',
    getMermaid: vi.fn<DiagramPlugin['getMermaid']>(() => ({
      initialize() {},
      render: async () => ({svg: '<svg></svg>'}),
    })),
  }))
}

describe('themedMermaid', () => {
  it('builds the diagram plugin again on a Theme switch, and not on a re-render', () => {
    const create = fakeCreate()
    const ocean = resolveTheme(theme({dark: required}), 'dark')

    const first = themedMermaid(create, ocean)

    const again = themedMermaid(
      create,
      resolveTheme(theme({dark: required}), 'dark')
    )

    const switched = themedMermaid(create, resolveTheme(hearth, 'dark'))

    expect(again).toBe(first)
    expect(switched).not.toBe(first)
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('makes Mermaid take the plugin’s Theme before each draw', () => {
    const create = fakeCreate()
    const plugin = themedMermaid(create, resolveTheme(hearth, 'light'))

    plugin.getMermaid()

    const [built] = create.mock.results
    expect(built?.value.getMermaid).toHaveBeenCalledWith({})
  })
})
