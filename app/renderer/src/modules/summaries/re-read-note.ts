import type {SummaryPlan} from '@uz/contract/commands'
import type {SummaryTarget} from '@uz/contract/summaries'

import {reReadNoteText} from '#modules/turns/main'

/** Main reads a Thread as text only on a Model other than the Reply's. */
export function summaryReReadNote(target: SummaryTarget, plan: SummaryPlan) {
  if (target.kind !== 'thread' || plan.forksSession) return null

  return reReadNoteText('Summarizing with another Model', plan.tokens)
}
