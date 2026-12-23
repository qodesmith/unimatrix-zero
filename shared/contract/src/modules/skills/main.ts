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
  folder: FolderSchema,
  /**
   * From the nearest plugin manifest above its real folder: Codex puts it
   * before the name, and Claude does as `claudePluginName` gives it.
   */
  namespace: z.string().min(1).nullable(),
  /** Subfolders not used, because their Skill has this one's name. */
  leftOut: z.array(z.string().min(1)),
})

export type Skill = z.infer<typeof SkillSchema>

export const SkillFolderEntrySchema = z.strictObject({
  id: z.uuid(),
  folder: FolderSchema,
  onInNewTrees: z.boolean(),
  /** Empty while the folder can't be read. */
  skills: z.array(SkillSchema),
  missing: z.boolean(),
})

export type SkillFolderEntry = z.infer<typeof SkillFolderEntrySchema>

export const PluginMcpServerSchema = McpServerDraftSchema.extend({
  id: McpServerIdSchema,
  /** A local server the user hasn't accepted in this form: off everywhere. */
  toReview: z.boolean(),
  /** Trees with its switch on: once accepted, a held server is on there. */
  onInTrees: z.number().int().nonnegative(),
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

export const PluginFoundSchema = PluginEntrySchema.pick({
  folder: true,
  name: true,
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

export const FolderSkillRefSchema = z.strictObject({
  folderId: z.uuid(),
  name: SkillNameSchema,
})

export type FolderSkillRef = z.infer<typeof FolderSkillRefSchema>

export const PluginSkillRefSchema = z.strictObject({
  pluginId: z.uuid(),
  name: SkillNameSchema,
})

export type PluginSkillRef = z.infer<typeof PluginSkillRefSchema>

export const OWN_SKILL_FOLDERS = ['.agents/skills', '.claude/skills'] as const

/** POSIX-style, from its Working copy's root, such as `.agents/skills/review`. */
export const OwnSkillPathSchema = z
  .string()
  .regex(/^\.(?:agents|claude)\/skills\/[^/\\\p{Cc}]+$/u)
  .refine(path => !/\/\.\.?$/u.test(path), 'Not . or ..')

export const OwnSkillSwitchSchema = z.strictObject({
  path: OwnSkillPathSchema,
  /** As that Skill was last found. */
  name: SkillNameSchema,
  namespace: z.string().min(1).nullable(),
  on: z.boolean(),
})

export type OwnSkillSwitch = z.infer<typeof OwnSkillSwitchSchema>

export const OwnSkillSchema = SkillSchema.pick({
  name: true,
  description: true,
  folder: true,
  namespace: true,
}).extend({path: OwnSkillPathSchema})

export type OwnSkill = z.infer<typeof OwnSkillSchema>

export const SkillConfigSchema = SkillSchema.pick({
  name: true,
  folder: true,
  namespace: true,
})

export type SkillConfig = z.infer<typeof SkillConfigSchema>

export const SkillOriginSchema = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('folder'), folder: FolderSchema}),
  z.strictObject({
    type: z.literal('plugin'),
    name: z.string().min(1),
    folder: FolderSchema,
  }),
  z.strictObject({type: z.literal('tree'), path: OwnSkillPathSchema}),
])

export type SkillOrigin = z.infer<typeof SkillOriginSchema>

export const SkillClashSchema = z.strictObject({
  name: z.string().min(1),
  on: SkillOriginSchema,
  off: SkillOriginSchema,
})

export type SkillClash = z.infer<typeof SkillClashSchema>

/** Off in the Trees that have only some of its Plugin on. */
export const NewPluginPartSchema = z.strictObject({
  plugin: z.string().min(1),
  type: z.enum(['skill', 'mcp-server']),
  name: z.string().min(1),
})

export type NewPluginPart = z.infer<typeof NewPluginPartSchema>

/** What `claude` refuses in a Plugin's name. */
const REFUSED_BY_CLAUDE =
  /[@:\s/\\\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\u2028\u2029\p{Default_Ignorable_Code_Point}\u2800]+/u

export function claudePluginName(name: string) {
  const words = name.split(REFUSED_BY_CLAUDE).filter(word => word !== '')

  if (words.join('') === name) return name

  return words.join('-').toLowerCase() || 'plugin'
}

export type NamedSkill = Pick<Skill, 'name' | 'namespace'>

/** The name Codex knows a Skill by. */
export function calledAs({name, namespace}: NamedSkill) {
  return namespace === null ? name : `${namespace}:${name}`
}

/**
 * Two Skills that share a key can't both be on in a Tree. Lowercased, since a
 * case-insensitive disk can't hold both `Foo` and `foo` in Claude's plugin
 * folder.
 */
export function clashKeys(skill: NamedSkill) {
  const onClaude =
    skill.namespace === null
      ? skill.name
      : `${claudePluginName(skill.namespace)}:${skill.name}`

  return [onClaude, calledAs(skill)].map(key => key.toLowerCase())
}
