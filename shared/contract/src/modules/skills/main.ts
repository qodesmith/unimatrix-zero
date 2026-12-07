import {
  McpServerIdSchema,
  McpServerNameSchema,
  McpTransportSchema,
} from '#modules/mcp-servers/main'
import {z} from 'zod'

const FolderSchema = z.string().min(1)

/** Codex's limit. */
const SKILL_NAME_MAX_LENGTH = 64

const PATH_OR_CONTROL_CHARACTER = /[/\\\p{Cc}]/u

/** A Skill's name names the link that loads it, so it must be a folder name. */
export const SkillNameSchema = z
  .string()
  .min(1)
  .max(SKILL_NAME_MAX_LENGTH)
  .refine(name => name === name.trim(), 'No space at either end')
  .refine(name => name !== '.' && name !== '..', 'Not . or ..')
  .refine(
    name => !PATH_OR_CONTROL_CHARACTER.test(name),
    'No slash, backslash or control character'
  )

export const SkillSchema = z.strictObject({
  name: SkillNameSchema,
  description: z.string(),
  /** The folder holding its `SKILL.md`. */
  folder: FolderSchema,
})

export type Skill = z.infer<typeof SkillSchema>

export const SkillFolderEntrySchema = z.strictObject({
  id: z.uuid(),
  folder: FolderSchema,
  onInNewTrees: z.boolean(),
  /** Read afresh at each scan; empty while the folder can't be read. */
  skills: z.array(SkillSchema),
  missing: z.boolean(),
})

export type SkillFolderEntry = z.infer<typeof SkillFolderEntrySchema>

export const PluginMcpServerSchema = z.strictObject({
  id: McpServerIdSchema,
  name: McpServerNameSchema,
  transport: McpTransportSchema,
  /** A local server the user hasn't accepted in this form: off everywhere. */
  toReview: z.boolean(),
})

export type PluginMcpServer = z.infer<typeof PluginMcpServerSchema>

/** Words a non-developer can read, such as "Hooks, which never run". */
const UnsupportedSchema = z.array(z.string().min(1))

export const PluginEntrySchema = z.strictObject({
  id: z.uuid(),
  folder: FolderSchema,
  name: z.string().min(1),
  onInNewTrees: z.boolean(),
  skills: z.array(SkillSchema),
  mcpServers: z.array(PluginMcpServerSchema),
  unsupported: UnsupportedSchema,
  missing: z.boolean(),
})

export type PluginEntry = z.infer<typeof PluginEntrySchema>

export const SkillLibrarySchema = z.strictObject({
  folders: z.array(SkillFolderEntrySchema),
  plugins: z.array(PluginEntrySchema),
})

export type SkillLibrary = z.infer<typeof SkillLibrarySchema>

/** What a Plugin folder holds, read before anything is saved. */
export const PluginFoundSchema = z.strictObject({
  folder: FolderSchema,
  name: z.string().min(1),
  skills: z.array(SkillSchema),
  mcpServers: z.array(
    z.strictObject({name: McpServerNameSchema, transport: McpTransportSchema})
  ),
  unsupported: UnsupportedSchema,
  /** Parts of its MCP servers the app can't hold. */
  dropped: z.array(z.string().min(1)),
})

export type PluginFound = z.infer<typeof PluginFoundSchema>

export const VendorSkillFolderSchema = z.enum(['claude', 'agents'])

export type VendorSkillFolder = z.infer<typeof VendorSkillFolderSchema>

/** A Tree's switch for one of a Plugin's Skills. */
export const PluginSkillRefSchema = z.strictObject({
  pluginId: z.uuid(),
  name: SkillNameSchema,
})

export type PluginSkillRef = z.infer<typeof PluginSkillRefSchema>

/** A Skill switched on in the Tree, as a Reply loads it. */
export const SkillConfigSchema = z.strictObject({
  name: SkillNameSchema,
  folder: FolderSchema,
})

export type SkillConfig = z.infer<typeof SkillConfigSchema>
