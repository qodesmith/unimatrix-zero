import type {SkillConfig} from '@uz/contract/skills'

import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const SKILL_SET_PLUGIN = 'library'

/** A case-insensitive file system holds one link per name in any case. */
function oncePerName(skills: SkillConfig[]) {
  const byName = new Map<string, SkillConfig>()

  for (const skill of skills) {
    const key = skill.name.toLowerCase()

    if (!byName.has(key)) byName.set(key, skill)
  }

  return [...byName.values()]
}

function keyOf(skills: SkillConfig[]) {
  const sorted = skills
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map(({name, folder}) => [name, folder])

  return createHash('sha256')
    .update(JSON.stringify(sorted))
    .digest('hex')
    .slice(0, 16)
}

/**
 * `claude` runs a plugin folder's hooks and loads its other parts, so it never
 * gets the user's: only links to the Tree's Skills, under a name of the app's.
 */
export function skillSetFolder(
  skills: SkillConfig[],
  configDir: string,
  platform: NodeJS.Platform
) {
  const linked = oncePerName(skills)
  const sets = path.join(path.dirname(configDir), 'skill-sets')
  const folder = path.join(sets, keyOf(linked))

  if (fs.existsSync(folder)) return folder

  fs.mkdirSync(sets, {recursive: true})
  const building = fs.mkdtempSync(path.join(sets, '.building-'))

  fs.mkdirSync(path.join(building, '.claude-plugin'))
  fs.writeFileSync(
    path.join(building, '.claude-plugin', 'plugin.json'),
    JSON.stringify({name: SKILL_SET_PLUGIN})
  )
  fs.mkdirSync(path.join(building, 'skills'))

  for (const {name, folder: target} of linked) {
    fs.symlinkSync(
      target,
      path.join(building, 'skills', name),
      platform === 'win32' ? 'junction' : 'dir'
    )
  }

  try {
    fs.renameSync(building, folder)
  } catch (error) {
    fs.rmSync(building, {recursive: true, force: true})

    // Another Reply built the same set first.
    if (!fs.existsSync(folder)) throw error
  }

  return folder
}
