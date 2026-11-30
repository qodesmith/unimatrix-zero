import type {WorkInFolderEvent} from './machine'
import type {CommandOutcome} from '@uz/contract/commands'

interface WorkInFolderInput {
  /** Picks the folder with the user when `folder` is null. */
  run: (folder: string | null) => Promise<CommandOutcome<'tree.work-in-folder'>>
  folder: string | null
  send: (event: WorkInFolderEvent) => void
}

/** `TREE_CHANGED` brings the Linked folder. */
export async function workInFolder({run, folder, send}: WorkInFolderInput) {
  const outcome = await run(folder)

  if (!outcome.ok) {
    send({type: 'refused', error: outcome.error.message})

    return
  }

  switch (outcome.value.outcome) {
    case 'linked':
      send({type: 'linked'})
      break
    case 'canceled':
      send({type: 'canceled'})
      break
    case 'not-empty':
      send({type: 'found-not-empty'})
      break
    default:
      throw new Error('Unknown outcome.')
  }
}
