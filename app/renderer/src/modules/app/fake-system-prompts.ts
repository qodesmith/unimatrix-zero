import type {Answers} from '#modules/test-main/main'
import type {AppEvent} from '@uz/contract/events'
import type {Settings} from '@uz/contract/settings'
import type {SystemPromptEntry} from '@uz/contract/system-prompts'

import {DEFAULT_SETTINGS} from '@uz/contract/settings'

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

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

  function changed() {
    publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})
  }

  function ownIndex(id: string) {
    return library.findIndex(entry => entry.id === id && !entry.preset)
  }

  const answers: Answers = {
    'system-prompt.create': ({name, text}) => {
      const entry = {id: crypto.randomUUID(), name, text, preset: false}

      library.push(entry)
      changed()

      return {ok: true, value: entry}
    },
    'system-prompt.update': ({id, name, text}) => {
      const index = ownIndex(id)

      if (index === -1) return gone

      const entry = {id, name, text, preset: false}

      library[index] = entry
      changed()

      return {ok: true, value: entry}
    },
    'system-prompt.delete': ({id}) => {
      const index = ownIndex(id)

      if (index === -1) return gone

      library.splice(index, 1)
      changed()

      if (settings.defaultSystemPromptId === id) {
        settings.defaultSystemPromptId = DEFAULT_SETTINGS.defaultSystemPromptId
        publish({type: 'SETTINGS_CHANGED', settings: {...settings}})
      }

      return {ok: true, value: {}}
    },
  }

  return {systemPrompts, answers}
}
