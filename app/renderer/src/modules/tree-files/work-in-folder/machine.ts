import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

/** `not-empty`: the Tree has files, and only an empty folder can take them. */
export type WorkInFolderState =
  | {status: 'idle'}
  | {status: 'linking'}
  | {status: 'not-empty'}
  | {status: 'refused'; error: string}

export type WorkInFolderEvent =
  | {type: 'started'}
  | {type: 'linked'}
  | {type: 'canceled'}
  | {type: 'found-not-empty'}
  | {type: 'refused'; error: string}
  | {type: 'dismissed'}

export const initialWorkInFolder: WorkInFolderState = {status: 'idle'}

const transitions = {
  idle: {started: () => ({status: 'linking'})},
  linking: {
    linked: () => initialWorkInFolder,
    canceled: () => initialWorkInFolder,
    'found-not-empty': () => ({status: 'not-empty'}),
    refused: (_, {error}) => ({status: 'refused', error}),
  },
  'not-empty': {
    started: () => ({status: 'linking'}),
    dismissed: () => initialWorkInFolder,
  },
  refused: {
    started: () => ({status: 'linking'}),
    dismissed: () => initialWorkInFolder,
  },
} satisfies Transitions<WorkInFolderState, WorkInFolderEvent>

export const workInFolderTransition = machine<
  WorkInFolderState,
  WorkInFolderEvent
>(transitions)
