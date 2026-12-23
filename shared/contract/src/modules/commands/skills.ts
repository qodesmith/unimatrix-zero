import {
  OwnSkillPathSchema,
  OwnSkillSchema,
  PluginEntrySchema,
  PluginFoundSchema,
  SkillClashSchema,
  SkillFolderEntrySchema,
  SkillLibrarySchema,
  SkillNameSchema,
  VendorSkillFolderSchema,
} from '#modules/skills/main'
import {TreeSchema} from '#modules/trees/main'
import {z} from 'zod'

const SkillFolderAddCommand = z.strictObject({
  type: z.literal('skill-folder.add'),
  folder: z.union([z.null(), VendorSkillFolderSchema]),
})

const SkillFolderSetOnInNewTreesCommand = z.strictObject({
  type: z.literal('skill-folder.set-on-in-new-trees'),
  id: z.uuid(),
  on: z.boolean(),
})

const SkillFolderDeleteCommand = z.strictObject({
  type: z.literal('skill-folder.delete'),
  id: z.uuid(),
})

const SkillsRescanCommand = z.strictObject({
  type: z.literal('skills.rescan'),
})

const PluginReadCommand = z.strictObject({
  type: z.literal('plugin.read'),
})

const PluginAddCommand = z.strictObject({
  type: z.literal('plugin.add'),
  folder: z.string().min(1),
})

const PluginSetOnInNewTreesCommand = z.strictObject({
  type: z.literal('plugin.set-on-in-new-trees'),
  id: z.uuid(),
  on: z.boolean(),
})

const PluginDeleteCommand = z.strictObject({
  type: z.literal('plugin.delete'),
  id: z.uuid(),
})

const PluginAcceptChangesCommand = z.strictObject({
  type: z.literal('plugin.accept-changes'),
  id: z.uuid(),
})

const TreeSetSkillCommand = z.strictObject({
  type: z.literal('tree.set-skill'),
  treeId: z.uuid(),
  folderId: z.uuid(),
  name: SkillNameSchema,
  on: z.boolean(),
})

const TreeSetPluginCommand = z.strictObject({
  type: z.literal('tree.set-plugin'),
  treeId: z.uuid(),
  pluginId: z.uuid(),
  on: z.boolean(),
})

const TreeSetPluginSkillCommand = z.strictObject({
  type: z.literal('tree.set-plugin-skill'),
  treeId: z.uuid(),
  pluginId: z.uuid(),
  name: SkillNameSchema,
  on: z.boolean(),
})

const TreeSetOwnSkillCommand = z.strictObject({
  type: z.literal('tree.set-own-skill'),
  treeId: z.uuid(),
  path: OwnSkillPathSchema,
  on: z.boolean(),
})

const TreeOwnSkillsCommand = z.strictObject({
  type: z.literal('tree.own-skills'),
  treeId: z.uuid(),
  replyId: z.uuid().nullable(),
})

export const SKILL_COMMANDS = [
  SkillFolderAddCommand,
  SkillFolderSetOnInNewTreesCommand,
  SkillFolderDeleteCommand,
  SkillsRescanCommand,
  PluginReadCommand,
  PluginAddCommand,
  PluginSetOnInNewTreesCommand,
  PluginDeleteCommand,
  PluginAcceptChangesCommand,
  TreeSetSkillCommand,
  TreeSetPluginCommand,
  TreeSetPluginSkillCommand,
  TreeSetOwnSkillCommand,
  TreeOwnSkillsCommand,
] as const

const Done = z.strictObject({})

const SkillSwitched = z.strictObject({
  tree: TreeSchema,
  clashes: z.array(SkillClashSchema),
})

export const SKILL_RESULTS = {
  'skill-folder.add': z.strictObject({
    entry: SkillFolderEntrySchema.nullable(),
  }),
  'skill-folder.set-on-in-new-trees': SkillFolderEntrySchema,
  'skill-folder.delete': Done,
  'skills.rescan': SkillLibrarySchema,
  'plugin.read': z.strictObject({found: PluginFoundSchema.nullable()}),
  'plugin.add': PluginEntrySchema,
  'plugin.set-on-in-new-trees': PluginEntrySchema,
  'plugin.delete': Done,
  'plugin.accept-changes': PluginEntrySchema,
  'tree.set-skill': SkillSwitched,
  'tree.set-plugin': SkillSwitched,
  'tree.set-plugin-skill': SkillSwitched,
  'tree.set-own-skill': SkillSwitched,
  'tree.own-skills': z.strictObject({skills: z.array(OwnSkillSchema)}),
} as const
