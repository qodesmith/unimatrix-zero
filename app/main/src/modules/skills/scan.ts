import type {Skill} from '@uz/contract/skills'

import {SkillNameSchema} from '@uz/contract/skills'
import fs from 'node:fs'
import path from 'node:path'
import {parse} from 'yaml'
import {z} from 'zod'

import {namespaceAbove} from './namespace-above'

const SKILL_FILE = 'SKILL.md'

const FrontmatterSchema = z.looseObject({
  name: z.string().trim().min(1).optional().catch(undefined),
  description: z.string().trim().min(1).optional().catch(undefined),
})

const FRONTMATTER = /^---\r?\n(?<yaml>[\s\S]*?)\r?\n---(?:\r?\n|$)/u

function frontmatterOf(yaml: string) {
  try {
    return FrontmatterSchema.safeParse(parse(yaml))
  } catch {
    return null
  }
}

function firstLine(body: string) {
  return (
    body
      .split('\n')
      .map(line => line.trim())
      .find(line => line !== '') ?? ''
  )
}

function readSkill(
  folder: string,
  text: string
): Pick<Skill, 'name' | 'description' | 'folder'> {
  const fallbackName = path.basename(folder)
  const match = FRONTMATTER.exec(text)
  const body = match ? text.slice(match[0].length) : text

  if (!match) return {name: fallbackName, description: firstLine(body), folder}

  const read = frontmatterOf(match.groups?.yaml ?? '')

  if (!read?.success) return {name: fallbackName, description: '', folder}

  return {
    name: read.data.name ?? fallbackName,
    description: read.data.description ?? firstLine(body),
    folder,
  }
}

function skillIn(folder: string): Skill | null {
  let text: string

  try {
    text = fs.readFileSync(path.join(folder, SKILL_FILE), 'utf8')
  } catch {
    return null
  }

  const skill = {
    ...readSkill(folder, text),
    namespace: namespaceAbove(folder),
    leftOut: [],
  }

  return SkillNameSchema.safeParse(skill.name).success ? skill : null
}

function childFolders(folder: string) {
  return fs
    .readdirSync(folder, {withFileTypes: true})
    .filter(entry => !entry.name.startsWith('.'))
    .map(entry => path.join(folder, entry.name))
    .toSorted()
}

/**
 * Kept to one per name in any case, the first given, which names the others'
 * folders from `base`.
 */
export function oncePerName(skills: Skill[], base: string) {
  const byName = new Map<string, Skill>()

  for (const skill of skills) {
    const key = skill.name.toLowerCase()
    const kept = byName.get(key)
    const from = path.relative(base, skill.folder) || '.'

    byName.set(key, kept ? {...kept, leftOut: [...kept.leftOut, from]} : skill)
  }

  return [...byName.values()]
}

/**
 * One per child folder holding `SKILL.md`, names repeated; null when
 * unreadable.
 */
export function childSkillsIn(folder: string): Skill[] | null {
  try {
    return childFolders(folder).flatMap(child => skillIn(child) ?? [])
  } catch {
    return null
  }
}

/**
 * Its own Skill when it holds `SKILL.md`, else one per child folder that does,
 * names repeated; null when it can't be read.
 */
export function skillsIn(folder: string): Skill[] | null {
  const own = skillIn(folder)

  return own ? [own] : childSkillsIn(folder)
}

interface ScannedFolder {
  skills: Skill[]
  missing: boolean
}

export function scanSkillFolder(folder: string): ScannedFolder {
  const skills = skillsIn(folder)

  return skills
    ? {skills: oncePerName(skills, folder), missing: false}
    : {skills: [], missing: true}
}
