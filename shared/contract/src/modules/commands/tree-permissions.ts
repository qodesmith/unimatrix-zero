import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {z} from 'zod'

/** A null mode takes the Tree's own away, so it uses the global one. */
const TreeSetPermissionModeCommand = z.strictObject({
  type: z.literal('tree.set-permission-mode'),
  treeId: z.uuid(),
  mode: PermissionModeSchema.nullable(),
})

const TreesUseGlobalPermissionModeCommand = z.strictObject({
  type: z.literal('trees.use-global-permission-mode'),
  treeIds: z.array(z.uuid()),
})

const TreeRevokeGrantCommand = z.strictObject({
  type: z.literal('tree.revoke-grant'),
  treeId: z.uuid(),
  grant: ApprovalGrantSchema,
})

/** A Tree's own Permission mode and its "Always allow in this Tree" grants. */
export const TREE_PERMISSION_COMMANDS = [
  TreeSetPermissionModeCommand,
  TreesUseGlobalPermissionModeCommand,
  TreeRevokeGrantCommand,
] as const
