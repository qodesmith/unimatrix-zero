import type {
  PluginEntry,
  Skill,
  SkillClash,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'

import {alsoIn} from './clashes'

export function skillsLine(skills: Skill[]) {
  return `Skills: ${skills.map(({name}) => name).join(', ')}`
}

export function toReview(plugin: PluginEntry) {
  return plugin.mcpServers.filter(server => server.toReview)
}

export function changesToReview(count: number) {
  return count === 1 ? '1 change to review' : `${count} changes to review`
}

function whereFrom(origin: SkillOrigin) {
  return origin.type === 'folder'
    ? origin.folder
    : `the Plugin “${origin.name}”`
}

function listOf(origins: SkillOrigin[]) {
  return new Intl.ListFormat('en', {type: 'conjunction'}).format(
    origins.map(whereFrom)
  )
}

/** Each Skill's name, with where else the library holds one called the same. */
export function markedNames(
  library: SkillLibrary,
  entry: SkillFolderEntry | PluginEntry
) {
  return entry.skills
    .map(({name}) => {
      const others = alsoIn(library, entry, name)

      return others.length === 0 ? name : `${name} (also in ${listOf(others)})`
    })
    .join(', ')
}

/** One sentence per Skill the library already holds under its name. */
export function alsoInSentences(
  library: SkillLibrary,
  entry: SkillFolderEntry | PluginEntry
) {
  return entry.skills.flatMap(({name}) => {
    const others = alsoIn(library, entry, name)

    return others.length === 0 ? [] : [`${name} is also in ${listOf(others)}.`]
  })
}

export function clashLine({name, on, off}: SkillClash) {
  return `Only one Skill named “${name}” can be on in a Tree: the one from ${whereFrom(on)} is on, and the one from ${whereFrom(off)} is off.`
}
