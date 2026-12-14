import type {RestoreEvent} from './machine'

import {useStateMachine} from '#modules/state-machine/main'
import {useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'

import {droppedArchive} from '../restore-words'
import {
  openArchive,
  openDroppedArchive,
  pickArchive,
  restoreArchive,
} from './actions'
import {initialRestore, restoreTransition} from './machine'

export function useRestore() {
  const queryClient = useQueryClient()

  const [state, send] = useStateMachine({
    transition: restoreTransition,
    initial: initialRestore,
  })

  function accepts(event: RestoreEvent) {
    return restoreTransition(state, event) !== state
  }

  async function pick() {
    if (!accepts({type: 'pickFailed', error: ''})) return

    await pickArchive({send})
  }

  const takesArchive = accepts({type: 'openAsked', request: ''})

  function asked() {
    const event = {type: 'openAsked', request: crypto.randomUUID()} as const

    if (!accepts(event)) return null

    send(event)

    return event.request
  }

  function openDropped(files: File[]) {
    if (!takesArchive) return

    const dropped = droppedArchive(files)

    if (!dropped.ok) {
      toast(dropped.error)

      return
    }

    const request = asked()

    if (request !== null) {
      void openDroppedArchive({file: dropped.file, request, send})
    }
  }

  function openFile(fileId: string) {
    const request = asked()

    if (request !== null) void openArchive({fileId, request, send})
  }

  function startRestore(event: RestoreEvent) {
    const next = restoreTransition(state, event)

    if (next === state) return

    send(event)

    if (next.status === 'restoring') {
      void restoreArchive({...next, send, queryClient})
    }
  }

  return {
    state,
    takesArchive,
    openDropped,
    openFile,
    pick,
    choose: (treeId: string, useArchived: boolean) =>
      send({type: 'chose', treeId, useArchived}),
    chooseSettings: (useSettings: boolean) =>
      send({type: 'settingsChosen', useSettings}),
    pressRestore: () => startRestore({type: 'restorePressed'}),
    confirmDelete: () => startRestore({type: 'deleteConfirmed'}),
    cancelDelete: () => send({type: 'deleteCanceled'}),
    dismiss: () => send({type: 'dismissed'}),
  }
}

export type Restore = ReturnType<typeof useRestore>
