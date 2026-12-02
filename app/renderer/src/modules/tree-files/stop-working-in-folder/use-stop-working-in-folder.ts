import type {StopWorkingState} from './machine'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'
import {useCallback} from 'react'

import {stopWorkingInFolder} from './actions'
import {initialStopWorking, stopWorkingTransition} from './machine'

function dialogView(state: StopWorkingState) {
  switch (state.status) {
    case 'idle':
      return {open: false, stopping: false, error: null}
    case 'asking':
      return {open: true, stopping: false, error: null}
    case 'stopping':
      return {open: true, stopping: true, error: null}
    case 'refused':
      return {open: true, stopping: false, error: state.error}
    default:
      throw new Error('Unknown stop working in a folder state.')
  }
}

export function useStopWorkingInFolder(treeId: string) {
  const [state, send] = useStateMachine({
    transition: stopWorkingTransition,
    initial: initialStopWorking,
  })

  const ask = useCallback(() => send({type: 'asked'}), [send])
  const cancel = useCallback(() => send({type: 'canceled'}), [send])

  function confirm() {
    if (stopWorkingTransition(state, {type: 'confirmed'}) === state) return

    send({type: 'confirmed'})
    void stopWorkingInFolder({
      run: async () =>
        bridge().send({type: 'tree.stop-working-in-folder', treeId}),
      send,
    })
  }

  return {
    ask,
    dialog: {...dialogView(state), onCancel: cancel, onConfirm: confirm},
  }
}
