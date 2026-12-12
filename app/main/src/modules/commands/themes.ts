import type {Handlers} from './handlers'

import {DEFAULT_SETTINGS} from '@uz/contract/settings'

import {NotFoundError} from './not-found'

const GONE = 'That theme is no longer in the list.'

type ThemeCommand = `theme.${string}`

export const themeHandlers = {
  'theme.import': ({theme}, {themes, now, publish}) => {
    const imported = themes.import(theme, now())
    publish({type: 'THEMES_CHANGED', themes: themes.list()})

    return imported
  },

  /** Deleting the chosen Theme puts Hearth back. */
  'theme.delete': ({id}, {themes, settings, publish}) => {
    if (!themes.delete(id)) throw new NotFoundError(GONE)

    publish({type: 'THEMES_CHANGED', themes: themes.list()})

    if (settings.read().themeId === id) {
      const saved = settings.update({themeId: DEFAULT_SETTINGS.themeId})
      publish({type: 'SETTINGS_CHANGED', settings: saved})
    }

    return {}
  },

  'theme.export': async ({id}, {themes}) => {
    const exported = await themes.export(id)

    if (!exported) {
      throw new NotFoundError(GONE)
    }

    return exported
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, ThemeCommand>>
