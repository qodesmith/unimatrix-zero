import type {SummaryPlan} from '@uz/contract/commands'
import type {SummaryTarget} from '@uz/contract/summaries'

import {reReadNoteText} from '#modules/turns/main'

/** Main reads a Thread as text when it has no session of the Reply's to fork. */
export function summaryReReadNote(target: SummaryTarget, plan: SummaryPlan) {
  if (target.kind !== 'thread' || plan.forksSession) return null

  return reReadNoteText('Summarizing', plan.tokens)
}
