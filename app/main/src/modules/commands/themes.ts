import type {Handlers} from './handlers'

import {NotFoundError} from './not-found'

type ThemeCommand = `theme.${string}`

export const themeHandlers = {
  'theme.import': ({theme}, {themes, now, publish}) => {
    const imported = themes.import(theme, now())
    publish({type: 'THEMES_CHANGED', themes: themes.list()})

    return imported
  },

  'theme.export': async ({id}, {themes}) => {
    const exported = await themes.export(id)

    if (!exported) {
      throw new NotFoundError('That theme is no longer in the list.')
    }

    return exported
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, ThemeCommand>>
