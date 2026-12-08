import {McpServerIdSchema} from '#modules/mcp-servers/main'
import {
  ApprovalGrantSchema,
  PermissionModeSchema,
} from '#modules/permissions/main'
import {
  FolderSkillRefSchema,
  OwnSkillSwitchSchema,
  PluginSkillRefSchema,
} from '#modules/skills/main'
import {TreeSystemPromptSchema} from '#modules/system-prompts/main'
import {TreeToolsSchema} from '#modules/tools/main'
import {z} from 'zod'

export const TREE_TITLE_MAX_LENGTH = 200

export const SETUP_COMMAND_MAX_LENGTH = 2000

export const TreeSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().nullable(),
  firstLine: z.string().max(TREE_TITLE_MAX_LENGTH).nullable(),
  createdAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime(),
  unseenFailure: z.boolean(),
  systemPrompt: TreeSystemPromptSchema,
  tools: TreeToolsSchema,
  mcpServerIds: z.array(McpServerIdSchema),
  folderSkills: z.array(FolderSkillRefSchema),
  pluginSkills: z.array(PluginSkillRefSchema),
  /** Plugins switched on as a whole: what one adds later comes on too. */
  wholePluginIds: z.array(z.uuid()),
  /** Each of its own Skills any scan has found, on or off. */
  ownSkills: z.array(OwnSkillSwitchSchema),
  setupCommand: z.string().max(SETUP_COMMAND_MAX_LENGTH).nullable(),
  /** Null while the Tree uses the global one. */
  permissionMode: PermissionModeSchema.nullable(),
  grants: z.array(ApprovalGrantSchema),
  /**
   * `replyId`: where its Thread ends, null while none is in it. `sync`: it
   * follows the Thread the Files section shows. `syncFailure`: the Thread sync
   * last failed to put there, until sync or a Put next succeeds.
   */
  linkedFolder: z
    .strictObject({
      path: z.string().min(1),
      replyId: z.uuid().nullable(),
      sync: z.boolean(),
      syncFailure: z
        .strictObject({replyId: z.uuid(), message: z.string().min(1)})
        .nullable(),
    })
    .nullable(),
})

export type Tree = z.infer<typeof TreeSchema>
