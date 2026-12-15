import type {RemoveEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface CountInput {
  count: () => Promise<CommandOutcome<'provider.running-replies'>>
  send: (event: RemoveEvent) => void
}

interface RemoveInput {
  remove: () => Promise<CommandOutcome<'provider.remove'>>
  send: (event: RemoveEvent) => void
}

/** Removing works without the count, so a refusal to count shows nothing. */
export async function countRunning({count, send}: CountInput) {
  const counted = await count()

  if (counted.ok) send({type: 'counted', count: counted.value.count})
}

/** `PROVIDER_STATUS` puts the tab back to Connect. */
export async function removeProvider({remove, send}: RemoveInput) {
  const outcome = await remove()

  send(
    outcome.ok
      ? {type: 'removed'}
      : {type: 'refused', error: outcome.error.message}
  )
}
