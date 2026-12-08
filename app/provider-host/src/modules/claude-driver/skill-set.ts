import type {SkillConfig} from '@uz/contract/skills'

import {claudePluginName} from '@uz/contract/skills'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const LIBRARY_PLUGIN = 'library'

interface SkillPlugin {
  name: string
  skills: SkillConfig[]
}

/** A case-insensitive file system holds one link per name in any case. */
function oncePerName(skills: SkillConfig[]) {
  const byName = new Map<string, SkillConfig>()

  for (const skill of skills) {
    const key = skill.name.toLowerCase()

    if (!byName.has(key)) byName.set(key, skill)
  }

  return [...byName.values()]
}

function pluginOf({namespace}: SkillConfig) {
  return namespace === null ? null : claudePluginName(namespace)
}

/** `library`, unless one of the user's Plugins has that name in any case. */
function libraryName(skills: SkillConfig[]) {
  const taken = new Set(skills.map(skill => pluginOf(skill)?.toLowerCase()))
  let name = LIBRARY_PLUGIN

  for (let count = 2; taken.has(name); count += 1) {
    name = `${LIBRARY_PLUGIN}-${count}`
  }

  return name
}

/** One per name Claude puts before a Skill's, `library` for none. */
function pluginsOf(skills: SkillConfig[]): SkillPlugin[] {
  const library = libraryName(skills)
  const byPlugin = new Map<string, SkillConfig[]>()

  for (const skill of skills) {
    const name = pluginOf(skill) ?? library
    byPlugin.set(name, [...(byPlugin.get(name) ?? []), skill])
  }

  return [...byPlugin]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, each]) => ({name, skills: oncePerName(each)}))
}

function keyOf(plugins: SkillPlugin[]) {
  const sorted = plugins.map(({name, skills}) => [
    name,
    skills
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map(skill => [skill.name, skill.folder]),
  ])

  return createHash('sha256')
    .update(JSON.stringify(sorted))
    .digest('hex')
    .slice(0, 16)
}

function buildPlugin(
  folder: string,
  {name, skills}: SkillPlugin,
  platform: NodeJS.Platform
) {
  fs.mkdirSync(path.join(folder, '.claude-plugin'), {recursive: true})
  fs.writeFileSync(
    path.join(folder, '.claude-plugin', 'plugin.json'),
    JSON.stringify({name})
  )
  fs.mkdirSync(path.join(folder, 'skills'))

  for (const {name: skill, folder: target} of skills) {
    fs.symlinkSync(
      target,
      path.join(folder, 'skills', skill),
      platform === 'win32' ? 'junction' : 'dir'
    )
  }
}

/**
 * `claude` runs a plugin folder's hooks and loads its other parts, so it never
 * gets the user's: only links to the Tree's Skills, in plugins of the app's
 * named as Codex names them. `allowed` names each Skill as `claude` does.
 */
export function skillSet(
  skills: SkillConfig[],
  configDir: string,
  platform: NodeJS.Platform
) {
  const plugins = pluginsOf(skills)
  const sets = path.join(path.dirname(configDir), 'skill-sets')
  const set = path.join(sets, keyOf(plugins))
  const folders = plugins.map((_plugin, index) => path.join(set, `${index}`))

  const allowed = plugins.flatMap(({name, skills: each}) =>
    each.map(skill => `${name}:${skill.name}`)
  )

  if (fs.existsSync(set)) return {folders, allowed}

  fs.mkdirSync(sets, {recursive: true})
  const building = fs.mkdtempSync(path.join(sets, '.building-'))

  for (const [index, plugin] of plugins.entries()) {
    buildPlugin(path.join(building, `${index}`), plugin, platform)
  }

  try {
    fs.renameSync(building, set)
  } catch (error) {
    fs.rmSync(building, {recursive: true, force: true})

    // Another Reply built the same set first.
    if (!fs.existsSync(set)) throw error
  }

  return {folders, allowed}
}
