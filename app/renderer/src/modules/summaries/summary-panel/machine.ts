import type {Transitions} from '#modules/state-machine/main'
import type {Command} from '@uz/contract/commands'
import type {SummaryFinished, SummaryProgress} from '@uz/contract/summaries'

import {machine} from '#modules/state-machine/main'

export type SummaryRun = Omit<
  Extract<Command, {type: 'summary.start'}>,
  'type'
> & {modelName: string; title: string}

export type PartsRead = Omit<SummaryProgress, 'type' | 'summaryId'>

export type SummaryPanelState =
  | {status: 'closed'}
  | {
      status: 'running'
      run: SummaryRun
      progress: PartsRead | null
      text: string
    }
  | {
      status: 'complete' | 'stopped'
      run: SummaryRun
      text: string
      copiedOrSaved: boolean
    }
  | {status: 'failed'; run: SummaryRun; message: string}

/** `Omit` on each member, keeping the union `status` narrows. */
type WithoutType<Event> = Event extends unknown ? Omit<Event, 'type'> : never

type Finished = WithoutType<SummaryFinished>

export type SummaryPanelEvent =
  | {type: 'started'; run: SummaryRun}
  | {type: 'progressed'; summaryId: string; progress: PartsRead}
  | {type: 'streamed'; summaryId: string; delta: string}
  | ({type: 'finished'} & Finished)
  | {type: 'copied'}
  | {type: 'saved'}
  | {type: 'closed'}

export const initialSummaryPanel: SummaryPanelState = {status: 'closed'}

function started(_: SummaryPanelState, {run}: {run: SummaryRun}) {
  return {status: 'running', run, progress: null, text: ''} as const
}

function closed() {
  return initialSummaryPanel
}

type Running = Extract<SummaryPanelState, {status: 'running'}>

type Done = Extract<SummaryPanelState, {status: 'complete' | 'stopped'}>

function finished(state: Running, event: Finished): SummaryPanelState {
  const {run, text} = state

  if (event.summaryId !== run.summaryId) return state

  switch (event.status) {
    case 'complete':
      return {status: 'complete', run, text: event.text, copiedOrSaved: false}
    case 'stopped':
      return {status: 'stopped', run, text, copiedOrSaved: false}
    case 'failed':
      return {status: 'failed', run, message: event.message}
    default:
      throw new Error('Unknown Summary finish.')
  }
}

function copiedOrSaved(state: Done) {
  return {...state, copiedOrSaved: true}
}

const done = {started, copied: copiedOrSaved, saved: copiedOrSaved, closed}

const transitions = {
  closed: {started},
  running: {
    started,
    progressed: (state, {summaryId, progress}) =>
      summaryId === state.run.summaryId ? {...state, progress} : state,
    streamed: (state, {summaryId, delta}) =>
      summaryId === state.run.summaryId
        ? {...state, text: state.text + delta}
        : state,
    finished,
    closed,
  },
  complete: done,
  stopped: done,
  failed: {started, closed},
} satisfies Transitions<SummaryPanelState, SummaryPanelEvent>

export const summaryPanelTransition = machine<
  SummaryPanelState,
  SummaryPanelEvent
>(transitions)

/**
 * Close asks first while a Summary runs, or when it would lose text not yet
 * copied or saved.
 */
export function asksToDiscard(state: SummaryPanelState) {
  switch (state.status) {
    case 'running':
      return true
    case 'complete':
    case 'stopped':
      return offersCopyAndSave(state) && !state.copiedOrSaved
    case 'closed':
    case 'failed':
      return false
    default:
      throw new Error('Unknown Summary panel state.')
  }
}

export function offersCopyAndSave(state: Done) {
  return state.text !== ''
}
