import type {ProviderId} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'

import {countThenSignOut, signOutNow} from './actions'
import {initialSignOut, signOutTransition} from './machine'

export function useSignOut(provider: ProviderId) {
  const [state, send] = useStateMachine({
    transition: signOutTransition,
    initial: initialSignOut,
  })

  async function signOut() {
    return bridge().send({type: 'provider.sign-out', provider})
  }

  function press() {
    if (signOutTransition(state, {type: 'pressed'}) === state) return

    send({type: 'pressed'})
    void countThenSignOut({
      count: async () =>
        bridge().send({type: 'provider.running-replies', provider}),
      signOut,
      send,
    })
  }

  function confirm() {
    if (signOutTransition(state, {type: 'confirmed'}) === state) return

    send({type: 'confirmed'})
    void signOutNow({signOut, send})
  }

  return {
    press,
    busy: state.status === 'counting' || state.status === 'signingOut',
    error: state.status === 'refused' ? state.error : null,
    asking: state.status === 'asking' ? state.count : null,
    confirm,
    cancel: () => send({type: 'canceled'}),
  }
}
