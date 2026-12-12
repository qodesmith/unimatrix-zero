import type {SummariesStore} from '../summaries-store'
import type {SummaryPanelEvent, SummaryPanelState, SummaryRun} from './machine'
import type {Command} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use, useCallback} from 'react'

import {sendPanel} from '../summaries-store'
import {closeSummary, saveSummary, startSummary, stopSummary} from './actions'
import {asksToDiscard} from './machine'

export const SummariesStoreContext = createContext<SummariesStore | null>(null)

function useSummariesStore() {
  const store = use(SummariesStoreContext)

  if (!store) throw new Error('Summaries need <SummariesProvider> above them')

  return store
}

async function command<C extends Command>(next: C) {
  return bridge().send(next)
}

function runOf(state: SummaryPanelState) {
  return state.status === 'closed' ? null : state.run
}

function start(store: SummariesStore, run: Omit<SummaryRun, 'summaryId'>) {
  void startSummary({
    run: {...run, summaryId: crypto.randomUUID()},
    replacing: runOf(store.state)?.summaryId ?? null,
    command,
    send: (event: SummaryPanelEvent) => sendPanel(store, event),
  })
}

/** For an entry point: it starts a Summary without following its text. */
export function useStartSummary() {
  const store = useSummariesStore()

  return (run: Omit<SummaryRun, 'summaryId'>) => start(store, run)
}

/**
 * True when starting a Summary now would discard one still running, or text not
 * yet copied or saved.
 */
export function useStartDiscards() {
  return useSelector(useSummariesStore(), asksToDiscard)
}

export function useSummaryPanel() {
  const store = useSummariesStore()
  const state = useSelector(store, current => current)

  const send = useCallback(
    (event: SummaryPanelEvent) => sendPanel(store, event),
    [store]
  )

  const stop = useCallback(() => {
    const current = store.state

    if (current.status === 'running') {
      void stopSummary({summaryId: current.run.summaryId, command})
    }
  }, [store])

  return {
    state,
    stop,
    save: async () => {
      const run = runOf(store.state)

      if (run) await saveSummary({summaryId: run.summaryId, command, send})
    },
    retry: () => {
      if (state.status === 'failed') start(store, state.run)
    },
    copied: () => send({type: 'copied'}),
    close: () => {
      const run = runOf(state)

      if (run) void closeSummary({summaryId: run.summaryId, command, send})
    },
  }
}
