import type {SummaryPanelEvent, SummaryRun} from './machine'
import type {Bridge} from '@uz/contract/bridge'

type Send = (event: SummaryPanelEvent) => boolean

type Command = Bridge['send']

/** One panel at a time: the Summary it replaces is closed in main. */
export async function startSummary({
  run,
  replacing,
  command,
  send,
}: {
  run: SummaryRun
  replacing: string | null
  command: Command
  send: Send
}) {
  send({type: 'started', run})

  if (replacing !== null) {
    await command({type: 'summary.close', summaryId: replacing})
  }

  const {summaryId, treeId, target, model} = run

  const outcome = await command({
    type: 'summary.start',
    summaryId,
    treeId,
    target,
    model,
  })

  if (!outcome.ok) {
    send({
      type: 'finished',
      summaryId,
      status: 'failed',
      message: outcome.error.message,
    })
  }
}

export async function stopSummary({
  summaryId,
  command,
}: {
  summaryId: string
  command: Command
}) {
  await command({type: 'summary.stop', summaryId})
}

/** Resolves once saved, or when the user canceled the picker. */
export async function saveSummary({
  summaryId,
  command,
  send,
}: {
  summaryId: string
  command: Command
  send: Send
}) {
  const outcome = await command({type: 'summary.save', summaryId})

  if (!outcome.ok) throw new Error(outcome.error.message)

  if (outcome.value.saved) send({type: 'saved'})
}

export async function closeSummary({
  summaryId,
  command,
  send,
}: {
  summaryId: string
  command: Command
  send: Send
}) {
  send({type: 'closed'})
  await command({type: 'summary.close', summaryId})
}
