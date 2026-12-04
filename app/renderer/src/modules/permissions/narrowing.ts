import type {PermissionMode} from '@uz/contract/permissions'

/**
 * A partial order: Full access is the widest and Supervised the narrowest.
 * Neither Auto nor Auto-accept edits contains the other, so each counts as
 * wider than the other (ADR 0023).
 */
function widerOrEqual(a: PermissionMode, b: PermissionMode) {
  return a === b || a === 'full-access' || b === 'supervised'
}

/**
 * The own modes the narrowing prompt lists when the global mode changes from
 * `from` to `to`: none unless the change narrows.
 */
export function listedOnNarrowing<
  T extends {permissionMode: PermissionMode | null},
>(trees: readonly T[], from: PermissionMode, to: PermissionMode): T[] {
  if (widerOrEqual(to, from)) return []

  return trees.filter(
    ({permissionMode}) =>
      permissionMode !== null && !widerOrEqual(to, permissionMode)
  )
}
