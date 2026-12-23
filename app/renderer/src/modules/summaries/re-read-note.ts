import type {SummaryPlan} from '@uz/contract/commands'
import type {SummaryTarget} from '@uz/contract/summaries'

import {reReadNoteText} from '#modules/turns/main'

export function summaryReReadNote(target: SummaryTarget, plan: SummaryPlan) {
  if (target.kind !== 'thread' || plan.forksSession) return null

  return reReadNoteText('Summarizing', plan.tokens)
}
