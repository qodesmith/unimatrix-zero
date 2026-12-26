import type {Settings} from '@uz/contract/settings'
import type {ThemeList} from '@uz/contract/theme'

import {fakeBridge, refusedWith, startingState} from '#modules/test-main/main'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {BUILT_IN_THEMES} from '@uz/contract/theme'

export function fakeMain(
  saved: Partial<Settings> = {},
  userThemes: ThemeList = []
) {
  const settings: Settings = {...DEFAULT_SETTINGS, ...saved}
  const themes = [...BUILT_IN_THEMES, ...userThemes]

  function themesChanged(): void {
    main.publish({type: 'THEMES_CHANGED', themes: [...themes]})
  }

  const main = fakeBridge({
    greeting: () =>
      startingState({settings: {...settings}, themes: [...themes]}),
    answers: {
      'settings.update': ({changes}) => {
        Object.assign(settings, changes)

        return {ok: true, value: {...settings}}
      },
      'theme.import': ({theme}) => {
        const index = themes.findIndex(entry => entry.theme.name === theme.name)
        const named = themes[index]

        if (named?.builtIn) {
          return refusedWith(
            `${theme.name} is the name of a built-in theme. Give yours another name in the file, then import it again.`
          )
        }

        const entry = {
          id: named?.id ?? crypto.randomUUID(),
          builtIn: false,
          theme,
        }

        if (named) themes[index] = entry
        else themes.push(entry)

        themesChanged()

        return {ok: true, value: {entry, replaced: named !== undefined}}
      },
      'theme.export': () => ({ok: true, value: {saved: true}}),
      'theme.delete': ({id}) => {
        const index = themes.findIndex(entry => entry.id === id)

        if (index === -1) {
          return {
            ok: false,
            error: {
              code: 'not-found',
              message: 'That theme is no longer in the list.',
            },
          }
        }

        themes.splice(index, 1)
        themesChanged()

        return {ok: true, value: {}}
      },
    },
  })

  return main
}
