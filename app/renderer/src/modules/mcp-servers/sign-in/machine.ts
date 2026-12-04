import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

export type SignInState =
  | {status: 'idle'}
  | {status: 'waiting'}
  | {status: 'refused'; error: string}

export type SignInEvent =
  | {type: 'clicked'}
  | {type: 'finished'}
  | {type: 'refused'; error: string}
  | {type: 'canceled'}

export const initialSignIn: SignInState = {status: 'idle'}

const transitions = {
  idle: {clicked: () => ({status: 'waiting'})},
  waiting: {
    finished: () => initialSignIn,
    refused: (_, {error}) => ({status: 'refused', error}),
    canceled: () => initialSignIn,
  },
  refused: {clicked: () => ({status: 'waiting'})},
} satisfies Transitions<SignInState, SignInEvent>

export const signInTransition = machine<SignInState, SignInEvent>(transitions)
