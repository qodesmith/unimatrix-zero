import {
  McpServerDraftSchema,
  McpServerIdSchema,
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

export const PluginMcpServerSchema = McpServerDraftSchema.extend({
  id: McpServerIdSchema,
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
  /** It has a manifest, so the Model knows its Skills as `<name>:<skill>`. */
  namespaced: z.boolean(),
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
export const PluginFoundSchema = PluginEntrySchema.pick({
  folder: true,
  name: true,
  namespaced: true,
  skills: true,
  unsupported: true,
}).extend({
  mcpServers: z.array(McpServerDraftSchema),
  /** Parts of its MCP servers the app can't hold. */
  dropped: z.array(z.string().min(1)),
})

export type PluginFound = z.infer<typeof PluginFoundSchema>

export const VendorSkillFolderSchema = z.enum(['claude', 'agents'])

export type VendorSkillFolder = z.infer<typeof VendorSkillFolderSchema>

/** A Tree's switch for one of a library folder's Skills. */
export const FolderSkillRefSchema = z.strictObject({
  folderId: z.uuid(),
  name: SkillNameSchema,
})

export type FolderSkillRef = z.infer<typeof FolderSkillRefSchema>

/** A Tree's switch for one of a Plugin's Skills. */
export const PluginSkillRefSchema = z.strictObject({
  pluginId: z.uuid(),
  name: SkillNameSchema,
})

export type PluginSkillRef = z.infer<typeof PluginSkillRefSchema>

/** A Skill switched on in the Tree, as a Reply loads it. */
export const SkillConfigSchema = SkillSchema.pick({
  name: true,
  folder: true,
}).extend({
  /** The Plugin name the Model sees before the Skill's; null for none. */
  plugin: z.string().min(1).nullable(),
})

export type SkillConfig = z.infer<typeof SkillConfigSchema>

export const SkillOriginSchema = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('folder'), folder: FolderSchema}),
  z.strictObject({type: z.literal('plugin'), name: z.string().min(1)}),
])

export type SkillOrigin = z.infer<typeof SkillOriginSchema>

/** Two Skills the Model would know by one name, so one stays off. */
export const SkillClashSchema = z.strictObject({
  name: z.string().min(1),
  on: SkillOriginSchema,
  off: SkillOriginSchema,
})

export type SkillClash = z.infer<typeof SkillClashSchema>

/** The name the Model knows a Skill by, on Claude and on Codex. */
export function calledAs(
  skill: string,
  plugin: Pick<PluginEntry, 'name' | 'namespaced'> | null
) {
  return plugin?.namespaced ? `${plugin.name}:${skill}` : skill
}

/** A case-insensitive disk can't hold both in Claude's link folder. */
export function sameCall(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase()
}
