import type {AdditionEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'
import type {McpServerEntry} from '@uz/contract/mcp-servers'

interface ImportInput {
  run: () => Promise<CommandOutcome<'mcp-server.import'>>
  send: (event: AdditionEvent) => void
}

export async function importServers({run, send}: ImportInput) {
  const outcome = await run()

  send(
    outcome.ok
      ? {type: 'imported', ...outcome.value}
      : {type: 'importRefused', error: outcome.error.message}
  )
}

interface AddInput {
  run: () => Promise<CommandOutcome<'mcp-server.add'>>
  send: (event: AdditionEvent) => void
  onAdded: (entries: McpServerEntry[]) => void
}

export async function addServers({run, send, onAdded}: AddInput) {
  const outcome = await run()

  if (!outcome.ok) {
    send({type: 'refused', error: outcome.error.message})

    return
  }

  send({type: 'added'})
  onAdded(outcome.value.entries)
}
