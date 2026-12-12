import type {Transitions} from '#modules/state-machine/main'
import type {ModelChoice} from '@uz/contract/providers'
import type {SummaryProgress, SummaryTarget} from '@uz/contract/summaries'

import {machine} from '#modules/state-machine/main'

export interface SummaryRun {
  summaryId: string
  treeId: string
  target: SummaryTarget
  model: ModelChoice
  modelName: string
  title: string
}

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
      kept: boolean
    }
  | {status: 'failed'; run: SummaryRun; message: string}

type Finished = {summaryId: string} & (
  | {status: 'complete'; text: string}
  | {status: 'stopped'}
  | {status: 'failed'; message: string}
)

export type SummaryPanelEvent =
  | {type: 'started'; run: SummaryRun}
  | {type: 'progressed'; summaryId: string; progress: PartsRead}
  | {type: 'streamed'; summaryId: string; delta: string}
  | ({type: 'finished'} & Finished)
  | {type: 'kept'}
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
      return {status: 'complete', run, text: event.text, kept: false}
    case 'stopped':
      return {status: 'stopped', run, text, kept: false}
    case 'failed':
      return {status: 'failed', run, message: event.message}
    default:
      throw new Error('Unknown Summary finish.')
  }
}

const done = {
  started,
  kept: (state: Done) => ({...state, kept: true}),
  closed,
}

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

/** Close asks first only when it would lose text not yet copied or saved. */
export function asksToDiscard(state: SummaryPanelState) {
  switch (state.status) {
    case 'running':
      return state.text !== ''
    case 'complete':
    case 'stopped':
      return state.text !== '' && !state.kept
    case 'closed':
    case 'failed':
      return false
    default:
      throw new Error('Unknown Summary panel state.')
  }
}
