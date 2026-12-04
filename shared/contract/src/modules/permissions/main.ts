import type {ApprovalAction} from '#modules/turns/main'

import {z} from 'zod'

export type {ApprovalAction} from '#modules/turns/main'

export const PermissionModeSchema = z.enum([
  'full-access',
  'auto',
  'auto-accept-edits',
  'supervised',
])

export type PermissionMode = z.infer<typeof PermissionModeSchema>

/**
 * A partial order: Full access is the widest and Supervised the narrowest.
 * Neither Auto nor Auto-accept edits contains the other, so each counts as
 * wider than the other.
 */
export function widerOrEqual(a: PermissionMode, b: PermissionMode) {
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

export const ApprovalGrantSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('edits-in-tree')}),
  z.strictObject({kind: z.literal('edit'), path: z.string().min(1)}),
  /** Covers only the form it was given for: inside the Sandbox or out. */
  z.strictObject({
    kind: z.literal('command'),
    command: z.string(),
    outsideSandbox: z.literal(true).optional(),
  }),
  z.strictObject({kind: z.literal('host'), host: z.string().min(1)}),
  z.strictObject({
    kind: z.literal('mcp-tool'),
    server: z.string(),
    tool: z.string(),
  }),
  z.strictObject({kind: z.literal('tool'), name: z.string().min(1)}),
])

export type ApprovalGrant = z.infer<typeof ApprovalGrantSchema>

export function grantsFor(action: ApprovalAction): ApprovalGrant[] {
  switch (action.kind) {
    case 'edit':
      return action.inTreeFiles
        ? [{kind: 'edits-in-tree'}]
        : action.paths.map(path => ({kind: 'edit', path}))
    case 'command':
      return [
        {
          kind: 'command',
          command: action.command,
          ...(action.outsideSandbox ? {outsideSandbox: true} : {}),
        },
      ]
    case 'host':
      return [{kind: 'host', host: action.host}]
    case 'mcp-tool':
      return [{kind: 'mcp-tool', server: action.server, tool: action.tool}]
    case 'tool':
      return [{kind: 'tool', name: action.name}]
    default:
      throw new Error('Unknown action.')
  }
}

export function sameGrant(a: ApprovalGrant, b: ApprovalGrant) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function withGrants(
  grants: ApprovalGrant[],
  added: ApprovalGrant[]
): ApprovalGrant[] {
  const all = [...grants]

  for (const grant of added) {
    if (!all.some(kept => sameGrant(kept, grant))) all.push(grant)
  }

  return all
}
