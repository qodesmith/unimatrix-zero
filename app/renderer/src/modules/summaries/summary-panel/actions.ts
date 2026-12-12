import type {SummaryPanelEvent, SummaryRun} from './machine'

import {bridge} from '#modules/bridge/main'

type Send = (event: SummaryPanelEvent) => boolean

/** One panel at a time: the Summary it replaces is closed in main. */
export async function startSummary({
  run,
  replacing,
  send,
}: {
  run: SummaryRun
  replacing: string | null
  send: Send
}) {
  send({type: 'started', run})

  if (replacing !== null) {
    await bridge().send({type: 'summary.close', summaryId: replacing})
  }

  const {summaryId, treeId, target, model} = run

  const outcome = await bridge().send({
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

export async function stopSummary({summaryId}: {summaryId: string}) {
  await bridge().send({type: 'summary.stop', summaryId})
}

/** Resolves once saved, or when the user canceled the picker. */
export async function saveSummary({
  summaryId,
  send,
}: {
  summaryId: string
  send: Send
}) {
  const outcome = await bridge().send({type: 'summary.save', summaryId})

  if (!outcome.ok) throw new Error(outcome.error.message)

  if (outcome.value.saved) send({type: 'saved'})
}

export async function closeSummary({
  summaryId,
  send,
}: {
  summaryId: string
  send: Send
}) {
  send({type: 'closed'})
  await bridge().send({type: 'summary.close', summaryId})
}
