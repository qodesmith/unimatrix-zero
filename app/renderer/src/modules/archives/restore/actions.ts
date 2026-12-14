import type {RestoreEvent} from './machine'
import type {QueryClient} from '@tanstack/react-query'
import type {RestorePreview} from '@uz/contract/archives'

import {bridge} from '#modules/bridge/main'
import {turnsKey} from '#modules/turns/main'
import {toast} from 'sonner'

import {droppedFileRefusal, restoredLine} from '../restore-words'

type Send = (event: RestoreEvent) => void

interface OpenInput {
  request: string
  send: Send
}

export async function openArchive({
  fileId,
  request,
  send,
}: OpenInput & {fileId: string}) {
  const outcome = await bridge().send({type: 'archive.open', fileId})

  send(
    outcome.ok
      ? {type: 'opened', request, preview: outcome.value}
      : {type: 'openFailed', request, error: outcome.error.message}
  )
}

export async function openDroppedArchive({
  file,
  request,
  send,
}: OpenInput & {file: File}) {
  const registered = await bridge().registerDroppedFile(file)

  if (!registered.ok) {
    send({
      type: 'openFailed',
      request,
      error: droppedFileRefusal(registered.error),
    })

    return
  }

  await openArchive({fileId: registered.id, request, send})
}

export async function pickArchive({send}: {send: Send}) {
  const outcome = await bridge().send({type: 'archive.pick'})

  if (!outcome.ok) {
    send({type: 'pickFailed', error: outcome.error.message})

    return
  }

  const {preview} = outcome.value

  if (preview !== null) send({type: 'picked', preview})
}

interface RestoreInput {
  preview: RestorePreview
  useArchived: readonly string[]
  useSettings: boolean
  send: Send
  queryClient: QueryClient
}

/**
 * Turns aren't refreshed by TREE_CHANGED, so a replaced Tree's are asked for
 * again.
 */
export async function restoreArchive({
  preview,
  useArchived,
  useSettings,
  send,
  queryClient,
}: RestoreInput) {
  const outcome = await bridge().send({
    type: 'archive.restore',
    archiveId: preview.archiveId,
    useArchived: [...useArchived],
    useSettings,
  })

  if (!outcome.ok) {
    send({type: 'restoreFailed', error: outcome.error.message})

    return
  }

  const restored = [...useArchived, ...preview.added.map(tree => tree.treeId)]

  for (const treeId of restored) {
    void queryClient.invalidateQueries({queryKey: turnsKey(treeId)})
  }

  send({type: 'restored'})
  toast(restoredLine(outcome.value.restored, useSettings))
}
