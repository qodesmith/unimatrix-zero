import type {
  PluginEntry,
  Skill,
  SkillClash,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'

import {alsoIn, originOf} from './clashes'

export function skillsLine(skills: Skill[]) {
  return `Skills: ${skills.map(({name}) => name).join(', ')}`
}

export function toReview(plugin: PluginEntry) {
  return plugin.mcpServers.filter(server => server.toReview)
}

export function changesToReview(count: number) {
  return count === 1 ? '1 change to review' : `${count} changes to review`
}

/** A Plugin's folder too, when another of `among` has its name. */
function whereFrom(origin: SkillOrigin, among: SkillOrigin[]) {
  if (origin.type === 'folder') return origin.folder

  const named = `the Plugin “${origin.name}”`

  const shared = among.some(
    other =>
      other !== origin && other.type === 'plugin' && other.name === origin.name
  )

  return shared ? `${named} at ${origin.folder}` : named
}

function listOf(origins: SkillOrigin[], entry: SkillFolderEntry | PluginEntry) {
  const among = [originOf(entry), ...origins]

  return new Intl.ListFormat('en', {type: 'conjunction'}).format(
    origins.map(origin => whereFrom(origin, among))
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

      return others.length === 0
        ? name
        : `${name} (also in ${listOf(others, entry)})`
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

    return others.length === 0
      ? []
      : [`${name} is also in ${listOf(others, entry)}.`]
  })
}

export function clashLine({name, on, off}: SkillClash) {
  const both = [on, off]

  return `Only one Skill named “${name}” can be on in a Tree: the one from ${whereFrom(on, both)} is on, and the one from ${whereFrom(off, both)} is off.`
}
