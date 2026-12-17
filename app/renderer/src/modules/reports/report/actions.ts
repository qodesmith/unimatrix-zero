import type {ReportEvent} from './machine'
import type {Bridge} from '@uz/contract/bridge'
import type {ReportRequest} from '@uz/contract/commands'

type Send = (event: ReportEvent) => void

interface ActionInput {
  request: ReportRequest
  command: Bridge['send']
  send: Send
}

/** Main builds the Report from the picker's value and the description. */
export async function sendReport({request, command, send}: ActionInput) {
  const outcome = await command({type: 'reports.send', ...request})

  send(
    outcome.ok
      ? {type: 'answered', result: outcome.value}
      : {type: 'refused', error: outcome.error.message}
  )
}

/** Opening the pre-filled issue copies the Report as well. */
export async function copyReport({
  request,
  command,
  send,
  andOpenIssue,
}: ActionInput & {andOpenIssue: boolean}) {
  const type = andOpenIssue ? 'reports.open-issue' : 'reports.copy'
  const outcome = await command({type, ...request})

  send(
    outcome.ok
      ? {type: 'copied'}
      : {type: 'refused', error: outcome.error.message}
  )
}
