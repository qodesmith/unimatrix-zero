import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Settings} from '@uz/contract/settings'
import type {SystemPromptEntry} from '@uz/contract/system-prompts'

import {DEFAULT_SETTINGS} from '@uz/contract/settings'

interface FakeSystemPromptsInput {
  library: SystemPromptEntry[]
  settings: Settings
  publish: (event: AppEvent) => void
}

export function fakeSystemPrompts({
  library,
  settings,
  publish,
}: FakeSystemPromptsInput) {
  function systemPrompts() {
    return {entries: library.map(entry => ({...entry}))}
  }

  function changeLibrary(
    command: Extract<Command, {type: `system-prompt.${string}`}>
  ): CommandOutcome<CommandType> {
    const index = library.findIndex(
      entry => 'id' in command && entry.id === command.id && !entry.preset
    )

    if (command.type === 'system-prompt.create') {
      const {name, text} = command
      const entry = {id: crypto.randomUUID(), name, text, preset: false}

      library.push(entry)
      publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})

      return {ok: true, value: entry}
    }

    if (index === -1) {
      return {ok: false, error: {code: 'not-found', message: 'Gone'}}
    }

    if (command.type === 'system-prompt.update') {
      const {id, name, text} = command
      const entry = {id, name, text, preset: false}

      library[index] = entry
      publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})

      return {ok: true, value: entry}
    }

    library.splice(index, 1)
    publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})

    if (settings.defaultSystemPromptId === command.id) {
      settings.defaultSystemPromptId = DEFAULT_SETTINGS.defaultSystemPromptId
      publish({type: 'SETTINGS_CHANGED', settings: {...settings}})
    }

    return {ok: true, value: {}}
  }

  return {systemPrompts, changeLibrary}
}
