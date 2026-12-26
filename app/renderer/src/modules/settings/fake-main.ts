import type {Bridge} from '@uz/contract/bridge'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Settings} from '@uz/contract/settings'
import type {Theme, ThemeList} from '@uz/contract/theme'

import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'

export function fakeMain(
  saved: Partial<Settings> = {},
  userThemes: ThemeList = []
) {
  const settings: Settings = {...DEFAULT_SETTINGS, ...saved}
  const themes = [...BUILT_IN_THEMES, ...userThemes]
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()

  function importTheme(theme: Theme) {
    const index = themes.findIndex(entry => entry.theme.name === theme.name)
    const named = themes[index]

    if (named?.builtIn) {
      return {
        ok: false,
        error: {
          code: 'handler-failed',
          message: `${theme.name} is the name of a built-in theme. Give yours another name in the file, then import it again.`,
        },
      }
    }

    const entry = {id: named?.id ?? crypto.randomUUID(), builtIn: false, theme}

    if (named) themes[index] = entry
    else themes.push(entry)

    for (const listener of listeners) {
      listener({type: 'THEMES_CHANGED', themes: [...themes]})
    }

    return {ok: true, value: {entry, replaced: named !== undefined}}
  }

  function deleteTheme(id: string) {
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

    for (const listener of listeners) {
      listener({type: 'THEMES_CHANGED', themes: [...themes]})
    }

    return {ok: true, value: {}}
  }

  function answer(command: Command) {
    if (command.type === 'theme.import') return importTheme(command.theme)

    if (command.type === 'theme.export') return {ok: true, value: {saved: true}}

    if (command.type === 'theme.delete') return deleteTheme(command.id)

    if (command.type !== 'settings.update') throw new Error('Not faked')

    Object.assign(settings, command.changes)

    return {ok: true, value: {...settings}}
  }

  async function send(command: Command) {
    sent.push(command)

    return answer(command)
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a test fake: it answers Settings and Theme commands alone
    send: send as Bridge['send'],
    subscribe: (listener: (event: AppEvent) => void) => {
      listeners.add(listener)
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
        settings: {...settings},
        systemPrompts: {entries: [...PRESETS]},
        mcpServers: {entries: []},
        mcpServerStatus: [],
        missingPrograms: [],
        skills: {folders: [], plugins: []},
        disk: {level: 'ok'},
        crash: null,
        layout: DEFAULT_LAYOUT,
        themes: [...themes],
      })

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  return {...bridge, sent}
}
