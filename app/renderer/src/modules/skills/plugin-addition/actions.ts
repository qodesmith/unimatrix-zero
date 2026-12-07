import type {PluginAdditionEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'
import type {PluginEntry} from '@uz/contract/skills'

interface ReadInput {
  run: () => Promise<CommandOutcome<'plugin.read'>>
  send: (event: PluginAdditionEvent) => void
}

export async function readPlugin({run, send}: ReadInput) {
  const outcome = await run()

  send(
    outcome.ok
      ? {type: 'read', found: outcome.value.found}
      : {type: 'readRefused', error: outcome.error.message}
  )
}

interface AddInput {
  run: () => Promise<CommandOutcome<'plugin.add'>>
  send: (event: PluginAdditionEvent) => void
  onAdded: (entry: PluginEntry) => void
}

export async function addPlugin({run, send, onAdded}: AddInput) {
  const outcome = await run()

  if (!outcome.ok) {
    send({type: 'refused', error: outcome.error.message})

    return
  }

  send({type: 'added'})
  onAdded(outcome.value)
}
