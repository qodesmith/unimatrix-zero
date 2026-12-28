import type {CheckEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface CheckNowInput {
  check: () => Promise<CommandOutcome<'updates.check'>>
  send: (event: CheckEvent) => void
}

export async function checkNow({check, send}: CheckNowInput) {
  const outcome = await check()

  send(
    outcome.ok
      ? {type: 'answered', outcome: outcome.value.outcome}
      : {type: 'refused', message: outcome.error.message}
  )
}
