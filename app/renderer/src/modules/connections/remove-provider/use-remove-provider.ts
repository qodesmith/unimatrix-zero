import type {RemoveState} from './machine'
import type {ProviderId} from '@uz/contract/providers'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'

import {countRunning, removeProvider} from './actions'
import {initialRemove, removeTransition} from './machine'

function dialogView(state: RemoveState) {
  switch (state.status) {
    case 'closed':
      return {open: false, count: null, removing: false, error: null}
    case 'asking':
      return {open: true, count: state.count, removing: false, error: null}
    case 'removing':
      return {open: true, count: state.count, removing: true, error: null}
    case 'refused':
      return {
        open: true,
        count: state.count,
        removing: false,
        error: state.error,
      }
    default:
      throw new Error('Unknown remove a Provider state.')
  }
}

export function useRemoveProvider(provider: ProviderId) {
  const [state, send] = useStateMachine({
    transition: removeTransition,
    initial: initialRemove,
  })

  function open() {
    if (removeTransition(state, {type: 'opened'}) === state) return

    send({type: 'opened'})
    void countRunning({
      count: async () =>
        bridge().send({type: 'provider.running-replies', provider}),
      send,
    })
  }

  function confirm() {
    if (removeTransition(state, {type: 'confirmed'}) === state) return

    send({type: 'confirmed'})
    void removeProvider({
      remove: async () => bridge().send({type: 'provider.remove', provider}),
      send,
    })
  }

  return {
    open,
    dialog: {
      ...dialogView(state),
      onConfirm: confirm,
      onCancel: () => send({type: 'canceled'}),
    },
  }
}
