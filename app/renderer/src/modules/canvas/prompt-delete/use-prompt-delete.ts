import {useStateMachine} from '#modules/state-machine/main'
import {useDeletePrompt} from '#modules/turns/main'
import {useCallback, useMemo} from 'react'

import {useCanvas} from '../canvas-context'
import {turnsFrom} from '../tree'
import {askToDelete} from './actions'
import {initialPromptDelete, promptDeleteTransition} from './machine'
import {deleteOffered} from './offered'

export function usePromptDelete(promptId: string) {
  const {treeId, index, onDeleteConfirmed} = useCanvas()
  const deletePrompt = useDeletePrompt(treeId)

  const [state, send] = useStateMachine({
    transition: promptDeleteTransition,
    initial: initialPromptDelete,
  })

  const turnIds = useMemo(() => turnsFrom(index, promptId), [index, promptId])

  const offered = deleteOffered(index, promptId)

  const arm = useCallback(() => send({type: 'armed'}), [send])
  const cancel = useCallback(() => send({type: 'canceled'}), [send])

  function confirm() {
    if (promptDeleteTransition(state, {type: 'confirmed'}) === state) return

    send({type: 'confirmed'})
    onDeleteConfirmed(promptId)
    void askToDelete({runDelete: async () => deletePrompt(promptId), send})
  }

  return {
    state,
    offered,
    turnCount: turnIds.length,
    arm,
    cancel,
    confirm,
  }
}
