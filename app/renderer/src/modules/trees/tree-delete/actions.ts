import type {TreeDeleteEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface TreeDeleteInput {
  runDelete: () => Promise<CommandOutcome<'trees.delete'>>
  send: (event: TreeDeleteEvent) => void
}

export async function deleteTree({runDelete, send}: TreeDeleteInput) {
  const outcome = await runDelete()

  if (!outcome.ok) send({type: 'refused', error: outcome.error.message})
}
