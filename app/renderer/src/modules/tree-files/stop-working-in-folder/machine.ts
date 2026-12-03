import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

export type StopWorkingState =
  | {status: 'idle'}
  | {status: 'asking'}
  | {status: 'stopping'}
  | {status: 'refused'; error: string}

export type StopWorkingEvent =
  | {type: 'asked'}
  | {type: 'canceled'}
  | {type: 'confirmed'}
  | {type: 'refused'; error: string}

export const initialStopWorking: StopWorkingState = {status: 'idle'}

const transitions = {
  idle: {asked: () => ({status: 'asking'})},
  asking: {
    canceled: () => initialStopWorking,
    confirmed: () => ({status: 'stopping'}),
  },
  stopping: {
    refused: (_, {error}) => ({status: 'refused', error}),
  },
  refused: {
    canceled: () => initialStopWorking,
    confirmed: () => ({status: 'stopping'}),
  },
} satisfies Transitions<StopWorkingState, StopWorkingEvent>

export const stopWorkingTransition = machine<
  StopWorkingState,
  StopWorkingEvent
>(transitions)
