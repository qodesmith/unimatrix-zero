import type {Transitions} from '#modules/state-machine/main'

import {machine} from '#modules/state-machine/main'

export type SignOutState =
  | {status: 'idle'}
  | {status: 'counting'}
  | {status: 'asking'; count: number}
  | {status: 'signingOut'}
  | {status: 'refused'; error: string}

export type SignOutEvent =
  | {type: 'pressed'}
  | {type: 'counted'; count: number}
  | {type: 'confirmed'}
  | {type: 'canceled'}
  | {type: 'signedOut'}
  | {type: 'refused'; error: string}

export const initialSignOut: SignOutState = {status: 'idle'}

/** Signing out asks first only while Replies run, since it stops them. */
function counted(_: SignOutState, {count}: {count: number}): SignOutState {
  return count === 0 ? {status: 'signingOut'} : {status: 'asking', count}
}

function refused(_: SignOutState, {error}: {error: string}): SignOutState {
  return {status: 'refused', error}
}

const transitions = {
  idle: {pressed: () => ({status: 'counting'})},
  counting: {counted, refused},
  asking: {
    confirmed: () => ({status: 'signingOut'}),
    canceled: () => initialSignOut,
  },
  signingOut: {
    signedOut: () => initialSignOut,
    refused,
  },
  refused: {pressed: () => ({status: 'counting'})},
} satisfies Transitions<SignOutState, SignOutEvent>

export const signOutTransition = machine<SignOutState, SignOutEvent>(
  transitions
)
