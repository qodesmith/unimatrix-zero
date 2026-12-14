import type {ReadOnlyDatabase} from '#modules/database/main'
import type {ArchivedTree} from './format'
import type {Writer} from './restore-rows'
import type {
  ArchivedPermissions,
  RestorePreview,
  RestoreRequest,
} from '@uz/contract/archives'
import type {PermissionMode} from '@uz/contract/permissions'

import {schema} from '#modules/database/main'
import {listedOnNarrowing, widerOrEqual} from '@uz/contract/permissions'
import {and, asc, inArray, isNotNull, notInArray} from 'drizzle-orm'

const {trees} = schema

type Reader = Pick<ReadOnlyDatabase, 'select'>

export function archivedPermissions(
  archived: ArchivedTree[],
  {added, different}: Pick<RestorePreview, 'added' | 'different'>
): ArchivedPermissions[] {
  const writable = new Set([...added, ...different].map(({treeId}) => treeId))

  return archived.flatMap(tree =>
    writable.has(tree.id) &&
    (tree.permissionMode !== null || tree.grants.length > 0)
      ? [
          {
            treeId: tree.id,
            title: tree.title,
            permissionMode: tree.permissionMode,
            grants: tree.grants,
          },
        ]
      : []
  )
}

export function ownModesHere(db: Reader): RestorePreview['ownModesHere'] {
  return db
    .select({
      treeId: trees.id,
      title: trees.title,
      permissionMode: trees.permissionMode,
    })
    .from(trees)
    .where(isNotNull(trees.permissionMode))
    .orderBy(asc(trees.createdAt), asc(trees.id))
    .all()
    .flatMap(({permissionMode, ...tree}) =>
      permissionMode === null ? [] : [{...tree, permissionMode}]
    )
}

/**
 * A restored Tree keeps its own mode when the global mode after the Restore
 * covers it, or the user keeps it, and its grants only when the user keeps
 * them (ADR 0023).
 */
export function withKeptPermissions(
  tree: ArchivedTree,
  {
    keepOwnModes,
    keepGrants,
  }: Pick<RestoreRequest, 'keepOwnModes' | 'keepGrants'>,
  globalMode: PermissionMode
): ArchivedTree {
  const mode = tree.permissionMode

  const keepsMode =
    mode !== null &&
    (widerOrEqual(globalMode, mode) || keepOwnModes.includes(tree.id))

  return {
    ...tree,
    permissionMode: keepsMode ? mode : null,
    grants: keepGrants.includes(tree.id) ? tree.grants : [],
  }
}

/**
 * Switches the given Trees to the global mode, but only those the narrowing
 * prompt lists for this change and not ones the Restore writes, so a stale list
 * can't widen a Tree. Returns the ids switched.
 */
export function switchTreesToGlobal(
  tx: Writer,
  treeIds: string[],
  {
    written,
    from,
    to,
  }: {written: string[]; from: PermissionMode; to: PermissionMode}
) {
  const listed = new Set(
    listedOnNarrowing(ownModesHere(tx), from, to).map(({treeId}) => treeId)
  )

  const switching = treeIds.filter(treeId => listed.has(treeId))

  if (switching.length === 0) return []

  return tx
    .update(trees)
    .set({permissionMode: null})
    .where(and(inArray(trees.id, switching), notInArray(trees.id, written)))
    .returning({id: trees.id})
    .all()
    .map(({id}) => id)
}
