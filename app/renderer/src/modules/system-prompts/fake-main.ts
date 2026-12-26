import type {Settings} from '@uz/contract/settings'
import type {SystemPromptEntry} from '@uz/contract/system-prompts'

import {fakeBridge, startingState} from '#modules/test-main/main'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'

interface Saved {
  settings?: Partial<Settings>
  own?: SystemPromptEntry[]
}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

export function ownEntry(fields: Partial<SystemPromptEntry> = {}) {
  return {
    id: crypto.randomUUID(),
    name: 'Mine',
    text: 'Answer like a pirate.',
    preset: false,
    ...fields,
  }
}

export function fakeMain(saved: Saved = {}) {
  const settings: Settings = {...DEFAULT_SETTINGS, ...saved.settings}
  const library = [...PRESETS, ...(saved.own ?? [])]

  function systemPrompts() {
    return {entries: library.map(entry => ({...entry}))}
  }

  function libraryChanged(): void {
    main.publish({
      type: 'SYSTEM_PROMPTS_CHANGED',
      systemPrompts: systemPrompts(),
    })
  }

  function settingsChanged(): void {
    main.publish({type: 'SETTINGS_CHANGED', settings: {...settings}})
  }

  function ownIndex(id: string) {
    return library.findIndex(entry => entry.id === id && !entry.preset)
  }

  const main = fakeBridge({
    greeting: () =>
      startingState({settings: {...settings}, systemPrompts: systemPrompts()}),
    answers: {
      'settings.update': ({changes}) => {
        Object.assign(settings, changes)
        settingsChanged()

        return {ok: true, value: {...settings}}
      },
      'system-prompt.create': ({name, text}) => {
        const entry = {id: crypto.randomUUID(), name, text, preset: false}

        library.push(entry)
        libraryChanged()

        return {ok: true, value: entry}
      },
      'system-prompt.update': ({id, name, text}) => {
        const index = ownIndex(id)

        if (index === -1) return gone

        const entry = {id, name, text, preset: false}

        library[index] = entry
        libraryChanged()

        return {ok: true, value: entry}
      },
      'system-prompt.delete': ({id}) => {
        const index = ownIndex(id)

        if (index === -1) return gone

        library.splice(index, 1)
        libraryChanged()

        if (settings.defaultSystemPromptId === id) {
          settings.defaultSystemPromptId =
            DEFAULT_SETTINGS.defaultSystemPromptId
          settingsChanged()
        }

        return {ok: true, value: {}}
      },
    },
  })

  return main
}
