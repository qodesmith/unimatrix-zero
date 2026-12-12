import type {SystemPrompts} from '#modules/system-prompts/main'
import type {HandlerDeps, Handlers} from './handlers'

import {NotFoundError} from './not-found'

type SystemPromptCommand = `system-prompt.${string}`

const GONE_FROM_LIBRARY = 'That System prompt is no longer in the library.'

function publishLibrary(
  systemPrompts: SystemPrompts,
  publish: HandlerDeps['publish']
) {
  publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts.list()})
}

export const systemPromptHandlers = {
  'system-prompt.create': ({name, text}, {now, systemPrompts, publish}) => {
    const entry = systemPrompts.create({name, text}, now())
    publishLibrary(systemPrompts, publish)

    return entry
  },

  'system-prompt.update': ({id, name, text}, {systemPrompts, publish}) => {
    const entry = systemPrompts.update(id, {name, text})

    if (!entry) throw new NotFoundError(GONE_FROM_LIBRARY)

    publishLibrary(systemPrompts, publish)

    return entry
  },

  'system-prompt.delete': ({id}, {systemPrompts, publish}) => {
    const deleted = systemPrompts.delete(id)

    if (!deleted) throw new NotFoundError(GONE_FROM_LIBRARY)

    publishLibrary(systemPrompts, publish)

    if (deleted.settings) {
      publish({type: 'SETTINGS_CHANGED', settings: deleted.settings})
    }

    return {}
  },
} satisfies Pick<Handlers, Extract<keyof Handlers, SystemPromptCommand>>
