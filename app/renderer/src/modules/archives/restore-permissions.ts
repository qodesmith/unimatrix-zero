import type {RestoreChoices} from './restore/machine'
import type {RestorePreview} from '@uz/contract/archives'
import type {ApprovalGrant, PermissionMode} from '@uz/contract/permissions'

import {listedOnNarrowing, widerOrEqual} from '@uz/contract/permissions'

type Choices = Pick<RestoreChoices, 'useArchived' | 'useSettings'>

/** The global mode every comparison uses: the one after the Restore. */
function globalModeAfter(
  {globalMode}: RestorePreview,
  {useSettings}: Pick<RestoreChoices, 'useSettings'>
) {
  return useSettings && globalMode.archived !== null
    ? globalMode.archived
    : globalMode.here
}

/** The archived Trees with an own mode or grants that the Restore writes. */
function writtenPermissions(preview: RestorePreview, {useArchived}: Choices) {
  const written = new Set([
    ...preview.added.map(({treeId}) => treeId),
    ...useArchived,
  ])

  return preview.archivedPermissions.filter(({treeId}) => written.has(treeId))
}

/** Restored Trees whose own mode the global mode doesn't cover. */
export function widerRestored(preview: RestorePreview, choices: Choices) {
  const global = globalModeAfter(preview, choices)

  return writtenPermissions(preview, choices).flatMap(tree =>
    tree.permissionMode !== null && !widerOrEqual(global, tree.permissionMode)
      ? [{...tree, permissionMode: tree.permissionMode}]
      : []
  )
}

export function grantsRestored(preview: RestorePreview, choices: Choices) {
  return writtenPermissions(preview, choices).filter(
    ({grants}) => grants.length > 0
  )
}

interface RestoredTree {
  treeId: string
  title: string | null
  /** Only when the global mode doesn't cover it. */
  wideMode: PermissionMode | null
  grants: ApprovalGrant[]
}

export function restoredTrees(
  preview: RestorePreview,
  choices: Choices
): RestoredTree[] {
  const wide = new Map(
    widerRestored(preview, choices).map(tree => [
      tree.treeId,
      tree.permissionMode,
    ])
  )

  const granted = new Map(
    grantsRestored(preview, choices).map(tree => [tree.treeId, tree.grants])
  )

  return preview.archivedPermissions.flatMap(({treeId, title}) =>
    wide.has(treeId) || granted.has(treeId)
      ? [
          {
            treeId,
            title,
            wideMode: wide.get(treeId) ?? null,
            grants: granted.get(treeId) ?? [],
          },
        ]
      : []
  )
}

/** The archive's global mode, when it sets one this one doesn't cover. */
export function wideningMode({globalMode}: RestorePreview) {
  const {here, archived} = globalMode

  return archived !== null && !widerOrEqual(here, archived) ? archived : null
}

/**
 * The Trees here the narrowing prompt would list for the archive's mode. A
 * Tree the Restore replaces takes the archived one's mode instead.
 */
export function narrowedHere(preview: RestorePreview, choices: Choices) {
  const {here, archived} = preview.globalMode

  if (!choices.useSettings || archived === null) return []

  const replaced = new Set(choices.useArchived)

  return listedOnNarrowing(
    preview.ownModesHere.filter(({treeId}) => !replaced.has(treeId)),
    here,
    archived
  )
}

function idsWhere(
  trees: {treeId: string}[],
  keep: (treeId: string) => boolean
) {
  return trees.flatMap(({treeId}) => (keep(treeId) ? [treeId] : []))
}

/** The request's own-mode and grant choices, for the Trees each list shows. */
export function permissionChoices(
  preview: RestorePreview,
  choices: RestoreChoices
) {
  return {
    keepOwnModes: idsWhere(widerRestored(preview, choices), treeId =>
      choices.keepOwnModes.includes(treeId)
    ),
    keepGrants: idsWhere(grantsRestored(preview, choices), treeId =>
      choices.keepGrants.includes(treeId)
    ),
    switchToGlobal: idsWhere(
      narrowedHere(preview, choices),
      treeId => !choices.keepHere.includes(treeId)
    ),
  }
}
