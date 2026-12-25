import type {WriteChoices} from './restore/machine'
import type {RestorePreview} from '@uz/contract/archives'
import type {DroppedFileError} from '@uz/contract/bridge'
import type {PermissionMode} from '@uz/contract/permissions'

import {MODE_NAMES} from '#modules/permissions/main'
import {ARCHIVE_EXTENSION} from '@uz/contract/archives'
import {formatSize} from '@uz/contract/sizes'

import {changesAnything} from './restore/machine'

type DifferentTree = RestorePreview['different'][number]

export const USE_SETTINGS_LABEL = 'Also use the Settings from this archive'

const USE_SETTINGS = `check ${USE_SETTINGS_LABEL}`

const KEEPING_YOURS =
  'Nothing to restore yet: you’re keeping every Tree as yours.'

export function turnCount(turns: number) {
  return turns === 1 ? '1 Turn' : `${turns} Turns`
}

function treeCount(trees: number) {
  return trees === 1 ? '1 Tree' : `${trees} Trees`
}

export function archivedTreeName(title: string | null) {
  return title ?? 'Untitled Tree'
}

export function droppedArchive(
  files: readonly File[]
): {ok: true; file: File} | {ok: false; error: string} {
  const archives = files.filter(({name}) =>
    name.toLowerCase().endsWith(ARCHIVE_EXTENSION)
  )

  const [only] = archives

  if (only === undefined) {
    return {
      ok: false,
      error: `Only an Archive (a ${ARCHIVE_EXTENSION} file) can be dropped here. To attach a file to a Prompt, drop it on the Input.`,
    }
  }

  if (archives.length > 1) {
    return {ok: false, error: 'Drop one Archive at a time.'}
  }

  return {ok: true, file: only}
}

export function droppedFileRefusal(error: DroppedFileError) {
  if (error.code !== 'no-path') return error.message

  return 'This Archive can’t be opened from where it was dragged. Save it to a folder on this computer, then drop it again.'
}

type TreeDifference = Pick<
  DifferentTree,
  'archivedOnly' | 'localOnly' | 'keepsLinkedFolder' | 'missing'
>

export function keepMineLine(tree: TreeDifference) {
  const {archivedOnly, keepsLinkedFolder, missing} = tree

  if (missing === 'attachments')
    return 'Leaves your Tree without some of its Attachments.'

  if (missing === 'files' && !keepsLinkedFolder)
    return 'Leaves your Tree without its files.'

  if (archivedOnly === 0) return 'Leaves your Tree as it is.'

  return `Leaves out ${turnCount(archivedOnly)} only the Archive has.`
}

const BACK_TO_ARCHIVED =
  'Its files go back to the archived Snapshots, and its title and Collection to the archived ones.'

export function archivedChoiceLine(tree: TreeDifference) {
  const {localOnly, keepsLinkedFolder, missing} = tree

  if (missing === 'attachments') {
    const back =
      'Brings back its Attachments, which are missing on this computer.'

    return keepsLinkedFolder
      ? `${back} None of yours are deleted.`
      : `${back} ${BACK_TO_ARCHIVED}`
  }

  if (missing === 'files') {
    return keepsLinkedFolder
      ? 'Brings back the earlier versions of its files. None of yours are deleted.'
      : 'Brings back its files, which are missing on this computer. Its title and Collection go back to the archived ones.'
  }

  const turns =
    localOnly === 0
      ? 'Adds the archived Turns.'
      : `Deletes ${turnCount(localOnly)} only you have.`

  if (!keepsLinkedFolder) return `${turns} ${BACK_TO_ARCHIVED}`

  return localOnly === 0 ? `${turns} None of yours are deleted.` : turns
}

export function nothingToRestoreLine(
  preview: RestorePreview,
  choices: WriteChoices
) {
  if (changesAnything(preview, choices)) return null

  const differs = preview.different.length > 0

  if (differs && preview.hasSettings) {
    return `${KEEPING_YOURS} Choose Use archived for one, or ${USE_SETTINGS}.`
  }

  if (differs) {
    return `${KEEPING_YOURS} Choose Use archived for one to restore it.`
  }

  if (preview.hasSettings) {
    return `Every Tree in this Archive is already here. To restore its Settings, ${USE_SETTINGS}.`
  }

  return 'Every Tree in this Archive is already here, so there’s nothing to restore.'
}

export function restoreSpaceLine(needed: number, free: number) {
  return `Needs ${formatSize(needed)} of space; ${formatSize(free)} is free.`
}

export function archivedOnLine(createdAt: string) {
  return `Archived ${new Date(createdAt).toLocaleDateString('en-US', {dateStyle: 'long'})}`
}

export function restoredLine(restored: number, useSettings: boolean) {
  if (!useSettings) return `Restored ${treeCount(restored)}.`

  if (restored === 0) return 'Restored the Settings.'

  return `Restored ${treeCount(restored)} and the Settings.`
}

export function deleteTitle(turns: number) {
  return `Delete ${turnCount(turns)}?`
}

export function ownModeLine(mode: PermissionMode) {
  return `Uses its own Permission mode: ${MODE_NAMES[mode]}`
}

export function settingsModeLine({
  here,
  archived,
}: {
  here: PermissionMode
  archived: PermissionMode
}) {
  return `Sets the Permission mode to ${MODE_NAMES[archived]} (this computer: ${MODE_NAMES[here]}).`
}

export function switchHereTitle(mode: PermissionMode) {
  return `Switch these Trees to ${MODE_NAMES[mode]} too?`
}

export function switchHereLine(mode: PermissionMode) {
  return `Each uses its own Permission mode, which can let the AI do things ${MODE_NAMES[mode]} wouldn’t. A Tree left ticked follows the global mode from its next Reply.`
}
