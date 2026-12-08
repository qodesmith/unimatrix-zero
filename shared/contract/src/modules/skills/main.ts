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
  /**
   * The name Codex puts before its name, and Claude as `claudePluginName` gives
   * it: the nearest plugin manifest's above its real folder (`codex-skills`).
   * Null for none.
   */
  namespace: z.string().min(1).nullable(),
  /**
   * Subfolders of its library folder or Plugin whose Skill has its name, so
   * isn't used.
   */
  leftOut: z.array(z.string().min(1)),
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

/** What a Plugin folder holds, read before anything is saved. */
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

/** The two folders at a Working copy's root whose Skills are the Tree's own. */
export const OWN_SKILL_FOLDERS = ['.agents/skills', '.claude/skills'] as const

/**
 * An own Skill's folder from its Working copy's root, POSIX-style, such as
 * `.agents/skills/review`: what its switch is kept by.
 */
export const OwnSkillPathSchema = z
  .string()
  .regex(/^\.(?:agents|claude)\/skills\/[^/\\\p{Cc}]+$/u)
  .refine(path => !/\/\.\.?$/u.test(path), 'Not . or ..')

/** A Tree's switch for one of its own Skills, from the first scan that found it. */
export const OwnSkillSwitchSchema = z.strictObject({
  path: OwnSkillPathSchema,
  /** As that Skill was last found, named as library Skills are. */
  name: SkillNameSchema,
  namespace: z.string().min(1).nullable(),
  on: z.boolean(),
})

export type OwnSkillSwitch = z.infer<typeof OwnSkillSwitchSchema>

/** A Skill in a Working copy's own `.agents/skills` or `.claude/skills`. */
export const OwnSkillSchema = SkillSchema.pick({
  name: true,
  description: true,
  folder: true,
  namespace: true,
}).extend({path: OwnSkillPathSchema})

export type OwnSkill = z.infer<typeof OwnSkillSchema>

/** A Skill switched on in the Tree, as a Reply loads it. */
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

/** Two Skills the Model would know by one name, so one stays off. */
export const SkillClashSchema = z.strictObject({
  name: z.string().min(1),
  on: SkillOriginSchema,
  off: SkillOriginSchema,
})

export type SkillClash = z.infer<typeof SkillClashSchema>

/** A part a Plugin gained, off in the Trees that have only some of it on. */
export const NewPluginPartSchema = z.strictObject({
  plugin: z.string().min(1),
  type: z.enum(['skill', 'mcp-server']),
  name: z.string().min(1),
})

export type NewPluginPart = z.infer<typeof NewPluginPartSchema>

/** Each run of what `claude` refuses in a Plugin's name (`claude-skills`). */
const REFUSED_BY_CLAUDE =
  /[@:\s/\\\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\u2028\u2029\p{Default_Ignorable_Code_Point}\u2800]+/u

/** Its name as `claude` accepts it: its kebab-case form when it refuses it. */
export function claudePluginName(name: string) {
  const words = name.split(REFUSED_BY_CLAUDE).filter(word => word !== '')

  if (words.join('') === name) return name

  return words.join('-').toLowerCase() || 'plugin'
}

export type NamedSkill = Pick<Skill, 'name' | 'namespace'>

/** The name the Model knows a Skill by on Codex, which shows it to the user. */
export function calledAs({name, namespace}: NamedSkill) {
  return namespace === null ? name : `${namespace}:${name}`
}

/**
 * Two Skills that share a key can't both be on in a Tree: their names on
 * Claude and on Codex, in any case, since a case-insensitive disk can't hold
 * both `Foo` and `foo` in one plugin folder of Claude's.
 */
export function clashKeys(skill: NamedSkill) {
  const onClaude =
    skill.namespace === null
      ? skill.name
      : `${claudePluginName(skill.namespace)}:${skill.name}`

  return [onClaude, calledAs(skill)].map(key => key.toLowerCase())
}
