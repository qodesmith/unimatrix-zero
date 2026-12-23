import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {z} from 'zod'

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

export const TREE_PERMISSION_COMMANDS = [
  TreeSetPermissionModeCommand,
  TreesUseGlobalPermissionModeCommand,
  TreeRevokeGrantCommand,
] as const
