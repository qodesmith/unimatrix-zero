import type {StopWorkingEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface StopWorkingInput {
  run: () => Promise<CommandOutcome<'tree.stop-working-in-folder'>>
  send: (event: StopWorkingEvent) => void
}

/** `TREE_CHANGED` takes the Linked folder away, and this machine with it. */
export async function stopWorkingInFolder({run, send}: StopWorkingInput) {
  const outcome = await run()

  if (!outcome.ok) send({type: 'refused', error: outcome.error.message})
}
