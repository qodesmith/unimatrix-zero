import type {RestoreChoices} from './restore/machine'
import type {RestorePreview} from '@uz/contract/archives'

import {listedOnNarrowing, widerOrEqual} from '@uz/contract/permissions'

type Choices = Pick<RestoreChoices, 'useArchived' | 'useSettings'>

/** The global mode every comparison uses: the one after the Restore. */
function globalModeAfter(
  {permissionMode}: RestorePreview,
  {useSettings}: Pick<RestoreChoices, 'useSettings'>
) {
  return useSettings && permissionMode.archived !== null
    ? permissionMode.archived
    : permissionMode.here
}

function restored(preview: RestorePreview, {useArchived}: Choices) {
  const written = new Set([
    ...preview.added.map(({treeId}) => treeId),
    ...useArchived,
  ])

  return preview.archivedPermissions.filter(({treeId}) => written.has(treeId))
}

/** Restored Trees whose own mode the global mode doesn't cover. */
export function widerRestored(preview: RestorePreview, choices: Choices) {
  const global = globalModeAfter(preview, choices)

  return restored(preview, choices).flatMap(tree =>
    tree.permissionMode !== null && !widerOrEqual(global, tree.permissionMode)
      ? [{...tree, permissionMode: tree.permissionMode}]
      : []
  )
}

export function grantsRestored(preview: RestorePreview, choices: Choices) {
  return restored(preview, choices).filter(({grants}) => grants.length > 0)
}

/** True when the archive's Settings would set a mode this one doesn't cover. */
export function settingsWiden({permissionMode}: RestorePreview) {
  return (
    permissionMode.archived !== null &&
    !widerOrEqual(permissionMode.here, permissionMode.archived)
  )
}

/**
 * The Trees here the narrowing prompt would list for the archive's mode. A
 * Tree the Restore replaces takes the archived one's mode instead.
 */
export function narrowedHere(preview: RestorePreview, choices: Choices) {
  const {here, archived} = preview.permissionMode

  if (!choices.useSettings || archived === null) return []

  const replaced = new Set(choices.useArchived)

  return listedOnNarrowing(
    preview.ownModesHere.filter(({treeId}) => !replaced.has(treeId)),
    here,
    archived
  )
}

function idsOf(trees: {treeId: string}[], keep: (treeId: string) => boolean) {
  return trees.flatMap(({treeId}) => (keep(treeId) ? [treeId] : []))
}

/** The request's own-mode and grant choices, for the Trees each list shows. */
export function permissionChoices(
  preview: RestorePreview,
  choices: RestoreChoices
) {
  return {
    keepOwnModes: idsOf(widerRestored(preview, choices), treeId =>
      choices.keepOwnModes.includes(treeId)
    ),
    keepGrants: idsOf(grantsRestored(preview, choices), treeId =>
      choices.keepGrants.includes(treeId)
    ),
    switchToGlobal: idsOf(
      narrowedHere(preview, choices),
      treeId => !choices.keepHere.includes(treeId)
    ),
  }
}
