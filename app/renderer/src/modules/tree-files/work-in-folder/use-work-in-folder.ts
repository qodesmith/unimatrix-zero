import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'
import {useCallback} from 'react'

import {workInFolder} from './actions'
import {initialWorkInFolder, workInFolderTransition} from './machine'

/**
 * The Thread ending at `replyId` goes into the folder; with null, main takes
 * the Tree's newest Reply's. `move` is "Move the Tree's files to a folder…",
 * which main lets take only a new or empty folder.
 */
export function useWorkInFolder(
  treeId: string,
  replyId: string | null,
  {move = false} = {}
) {
  const [state, send] = useStateMachine({
    transition: workInFolderTransition,
    initial: initialWorkInFolder,
  })

  function start(folder: string | null = null) {
    if (workInFolderTransition(state, {type: 'started'}) === state) return

    send({type: 'started'})
    void workInFolder({
      run: async picked =>
        bridge().send({
          type: move ? 'tree.move-files-to-folder' : 'tree.work-in-folder',
          treeId,
          replyId,
          folder: picked,
        }),
      folder,
      send,
    })
  }

  const dismiss = useCallback(() => send({type: 'dismissed'}), [send])

  return {
    start,
    linking: state.status === 'linking',
    dialog: {
      state,
      move,
      onPickEmpty: () => start(),
      onDismiss: dismiss,
    },
  }
}
