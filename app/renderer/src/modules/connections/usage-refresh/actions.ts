import type {UsageRefreshEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface UsageRefreshInput {
  refresh: () => Promise<CommandOutcome<'usage.refresh'>>
  send: (event: UsageRefreshEvent) => void
}

export async function askToRefresh({refresh, send}: UsageRefreshInput) {
  const outcome = await refresh()

  send(
    outcome.ok
      ? {type: 'refreshed'}
      : {type: 'refreshFailed', error: outcome.error.message}
  )
}
