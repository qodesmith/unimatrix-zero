import type {
  SummaryPanelEvent,
  SummaryPanelState,
} from './summary-panel/machine'
import type {AppEvent} from '@uz/contract/events'

import {Store} from '@tanstack/react-store'

import {
  initialSummaryPanel,
  summaryPanelTransition,
} from './summary-panel/machine'

export type SummariesStore = Store<SummaryPanelState>

export function createSummariesStore(): SummariesStore {
  return new Store<SummaryPanelState>(initialSummaryPanel)
}

/** Reports whether the panel took the event. */
export function sendPanel(store: SummariesStore, event: SummaryPanelEvent) {
  const before = store.state
  const after = summaryPanelTransition(before, event)

  if (after === before) return false

  store.setState(() => after)

  return true
}

export function applySummaryEvent(store: SummariesStore, event: AppEvent) {
  if (event.type === 'SUMMARY_PROGRESS') {
    const {summaryId, read, parts, atOnce, combining} = event
    const progress = {read, parts, atOnce, combining}

    sendPanel(store, {type: 'progressed', summaryId, progress})
  } else if (event.type === 'SUMMARY_TEXT') {
    sendPanel(store, {...event, type: 'streamed'})
  } else if (event.type === 'SUMMARY_FINISHED') {
    sendPanel(store, {...event, type: 'finished'})
  }
}
