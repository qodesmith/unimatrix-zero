import type {RestoreEvent} from './machine'
import type {Command} from '@uz/contract/commands'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'
import {useQueryClient} from '@tanstack/react-query'
import {useRef} from 'react'
import {toast} from 'sonner'

import {droppedArchive} from '../restore-words'
import {
  openArchive,
  openDroppedArchive,
  pickArchive,
  restoreArchive,
} from './actions'
import {initialRestore, restoreTransition} from './machine'

async function command<C extends Command>(next: C) {
  return bridge().send(next)
}

async function register(file: File) {
  return bridge().registerDroppedFile(file)
}

export function useRestore() {
  const queryClient = useQueryClient()

  const [state, dispatch] = useStateMachine({
    transition: restoreTransition,
    initial: initialRestore,
  })

  // A pick sends after the open dialog closes, when `state` may be stale.
  const latest = useRef(state)

  function send(event: RestoreEvent) {
    latest.current = restoreTransition(latest.current, event)
    dispatch(event)
  }

  function accepts(event: RestoreEvent) {
    return restoreTransition(latest.current, event) !== latest.current
  }

  const takesArchive =
    restoreTransition(state, {type: 'openAsked', request: ''}) !== state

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
      void openDroppedArchive({
        file: dropped.file,
        request,
        command,
        register,
        send,
      })
    }
  }

  function openFile(fileId: string) {
    const request = asked()

    if (request !== null) void openArchive({fileId, request, command, send})
  }

  async function pick() {
    if (!takesArchive) return

    const fileId = await pickArchive({command, onFailed: toast})

    if (fileId !== null) openFile(fileId)
  }

  function startRestore(event: RestoreEvent) {
    const next = restoreTransition(latest.current, event)

    if (next === latest.current) return

    send(event)

    if (next.status === 'restoring') {
      void restoreArchive({
        ...next,
        command,
        send,
        onRestored: toast,
        queryClient,
      })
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
    keepOwnMode: (treeId: string, keep: boolean) =>
      send({type: 'keepChosen', what: 'ownMode', treeId, keep}),
    keepGrants: (treeId: string, keep: boolean) =>
      send({type: 'keepChosen', what: 'grants', treeId, keep}),
    switchHere: (treeId: string, switched: boolean) =>
      send({type: 'switchChosen', treeId, switched}),
    pressRestore: () => startRestore({type: 'restorePressed'}),
    confirmDelete: () => startRestore({type: 'deleteConfirmed'}),
    cancelDelete: () => send({type: 'deleteCanceled'}),
    dismiss: () => send({type: 'dismissed'}),
  }
}

export type Restore = ReturnType<typeof useRestore>
