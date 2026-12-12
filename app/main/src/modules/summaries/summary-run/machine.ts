import type {Transitions} from '@uz/contract/state-machine'

import {machine} from '@uz/contract/state-machine'

export type SummaryRunState =
  | {status: 'running'}
  | {status: 'stopping'}
  | {status: 'complete'}
  | {status: 'stopped'}
  | {status: 'failed'}

export type SummaryRunEvent =
  | {type: 'stopAsked'}
  | {type: 'answered'}
  | {type: 'failed'}

export const initialSummaryRun: SummaryRunState = {status: 'running'}

function answered(): SummaryRunState {
  return {status: 'complete'}
}

const transitions = {
  running: {
    stopAsked: () => ({status: 'stopping'}),
    answered,
    failed: () => ({status: 'failed'}),
  },
  stopping: {
    answered,
    failed: () => ({status: 'stopped'}),
  },
  complete: {},
  stopped: {},
  failed: {},
} satisfies Transitions<SummaryRunState, SummaryRunEvent>

export const summaryRunTransition = machine<SummaryRunState, SummaryRunEvent>(
  transitions
)
