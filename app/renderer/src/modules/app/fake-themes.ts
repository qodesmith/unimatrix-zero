import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Theme, ThemeList} from '@uz/contract/theme'

export type ThemeCommand = Extract<Command, {type: `theme.${string}`}>

export function isThemeCommand(command: Command): command is ThemeCommand {
  return command.type.startsWith('theme.')
}

function sameName(a: Theme, b: Theme) {
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase()
}

interface FakeThemesInput {
  themes: ThemeList
  publish: (event: AppEvent) => void
}

/** Imports replace a user Theme of the same name, as main does. */
export function fakeThemes({themes, publish}: FakeThemesInput) {
  function importTheme(theme: Theme): CommandOutcome<'theme.import'> {
    const index = themes.findIndex(entry => sameName(entry.theme, theme))
    const named = themes[index]

    if (named?.builtIn) {
      return {
        ok: false,
        error: {
          code: 'handler-failed',
          message: `${named.theme.name} is the name of a built-in theme. Give yours another name in the file, then import it again.`,
        },
      }
    }

    const entry = {id: named?.id ?? crypto.randomUUID(), builtIn: false, theme}

    if (named) themes[index] = entry
    else themes.push(entry)

    publish({type: 'THEMES_CHANGED', themes: structuredClone(themes)})

    return {ok: true, value: {entry, replaced: named !== undefined}}
  }

  return function answer(command: ThemeCommand): CommandOutcome<CommandType> {
    if (command.type === 'theme.import') return importTheme(command.theme)

    return {ok: true, value: {saved: true}}
  }
}
