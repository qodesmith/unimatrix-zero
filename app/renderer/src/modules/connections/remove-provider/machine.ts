import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

/** `count` is how many Replies run, null until main has counted them. */
export type RemoveState =
  | {status: 'closed'}
  | {status: 'asking'; count: number | null}
  | {status: 'removing'; count: number | null}
  | {status: 'refused'; count: number | null; error: string}

export type RemoveEvent =
  | {type: 'opened'}
  | {type: 'counted'; count: number}
  | {type: 'confirmed'}
  | {type: 'canceled'}
  | {type: 'removed'}
  | {type: 'refused'; error: string}

export const initialRemove: RemoveState = {status: 'closed'}

const transitions = {
  closed: {opened: () => ({status: 'asking', count: null})},
  asking: {
    counted: (state, {count}) => ({...state, count}),
    confirmed: ({count}) => ({status: 'removing', count}),
    canceled: () => initialRemove,
  },
  removing: {
    removed: () => initialRemove,
    refused: ({count}, {error}) => ({status: 'refused', count, error}),
  },
  refused: {
    counted: (state, {count}) => ({...state, count}),
    confirmed: ({count}) => ({status: 'removing', count}),
    canceled: () => initialRemove,
  },
} satisfies Transitions<RemoveState, RemoveEvent>

export const removeTransition = machine<RemoveState, RemoveEvent>(transitions)
