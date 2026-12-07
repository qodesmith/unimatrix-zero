import type {Skill} from '@uz/contract/skills'

import {SkillNameSchema} from '@uz/contract/skills'
import fs from 'node:fs'
import path from 'node:path'
import {parse} from 'yaml'
import {z} from 'zod'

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

function readSkill(folder: string, text: string): Skill {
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

  const skill = readSkill(folder, text)

  return SkillNameSchema.safeParse(skill.name).success ? skill : null
}

function childFolders(folder: string) {
  return fs
    .readdirSync(folder, {withFileTypes: true})
    .filter(entry => !entry.name.startsWith('.'))
    .map(entry => path.join(folder, entry.name))
    .toSorted()
}

/** Kept to one per name in any case, the first given. */
export function oncePerName(skills: Skill[]) {
  const byName = new Map<string, Skill>()

  for (const skill of skills) {
    const key = skill.name.toLowerCase()

    if (!byName.has(key)) byName.set(key, skill)
  }

  return [...byName.values()]
}

interface ScannedFolder {
  skills: Skill[]
  missing: boolean
}

/** One Skill when it holds `SKILL.md`, else one per child folder that does. */
export function scanSkillFolder(folder: string): ScannedFolder {
  const own = skillIn(folder)

  if (own) return {skills: [own], missing: false}

  try {
    return {
      skills: oncePerName(
        childFolders(folder).flatMap(child => skillIn(child) ?? [])
      ),
      missing: false,
    }
  } catch {
    return {skills: [], missing: true}
  }
}
