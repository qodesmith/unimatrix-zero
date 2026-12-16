import type {UsageRefreshEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface UsageRefreshInput {
  refresh: () => Promise<CommandOutcome<'usage.refresh'>>
  send: (event: UsageRefreshEvent) => void
}

export async function askToRefresh({refresh, send}: UsageRefreshInput) {
  const outcome = await refresh()

  send({type: outcome.ok ? 'refreshed' : 'refreshFailed'})
}
