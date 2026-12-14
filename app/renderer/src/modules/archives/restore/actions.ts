import type {RestoreChoices, RestoreEvent} from './machine'
import type {QueryClient} from '@tanstack/react-query'
import type {RestorePreview} from '@uz/contract/archives'
import type {Bridge} from '@uz/contract/bridge'

import {turnsKey} from '#modules/turns/main'

import {permissionChoices} from '../restore-permissions'
import {droppedFileRefusal, restoredLine} from '../restore-words'

type Send = (event: RestoreEvent) => void

type Command = Bridge['send']

interface OpenInput {
  request: string
  command: Command
  send: Send
}

export async function openArchive({
  fileId,
  request,
  command,
  send,
}: OpenInput & {fileId: string}) {
  const outcome = await command({type: 'archive.open', fileId})

  send(
    outcome.ok
      ? {type: 'opened', request, preview: outcome.value}
      : {type: 'openFailed', request, error: outcome.error.message}
  )
}

export async function openDroppedArchive({
  file,
  request,
  command,
  register,
  send,
}: OpenInput & {file: File; register: Bridge['registerDroppedFile']}) {
  const registered = await register(file)

  if (!registered.ok) {
    send({
      type: 'openFailed',
      request,
      error: droppedFileRefusal(registered.error),
    })

    return
  }

  await openArchive({fileId: registered.id, request, command, send})
}

/** The picked Archive's id; null when the user cancels or main fails. */
export async function pickArchive({
  command,
  onFailed,
}: {
  command: Command
  onFailed: (error: string) => void
}) {
  const outcome = await command({type: 'archive.pick'})

  if (!outcome.ok) {
    onFailed(outcome.error.message)

    return null
  }

  return outcome.value.fileId
}

type RestoreInput = RestoreChoices & {
  preview: RestorePreview
  command: Command
  send: Send
  onRestored: (line: string) => void
  queryClient: QueryClient
}

/**
 * Turns aren't refreshed by TREE_CHANGED, so a replaced Tree's are asked for
 * again.
 */
export async function restoreArchive({
  preview,
  command,
  send,
  onRestored,
  queryClient,
  ...choices
}: RestoreInput) {
  const {useArchived, useSettings} = choices

  const outcome = await command({
    type: 'archive.restore',
    archiveId: preview.archiveId,
    useArchived,
    useSettings,
    ...permissionChoices(preview, choices),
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
  onRestored(restoredLine(outcome.value.restored, useSettings))
}
