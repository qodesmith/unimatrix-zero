import type {SkillOn} from './clashes'
import type {
  NewPluginPart,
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

/** What accepting a held server does in the Trees with its switch on. */
export function acceptingIn(trees: number) {
  switch (trees) {
    case 0:
      return 'Accepting leaves it off in every Tree.'
    case 1:
      return 'Accepting turns it on in 1 Tree.'
    default:
      return `Accepting turns it on in ${trees} Trees.`
  }
}

export function newPartLine({plugin, type, name}: NewPluginPart) {
  const part = type === 'skill' ? 'Skill' : 'MCP server'

  return `The Plugin “${plugin}” now has the ${part} “${name}”. It’s off in each Tree where only some of the Plugin’s parts are on.`
}

/** A Plugin's folder too, when another of `among` has its name. */
function whereFrom(origin: SkillOrigin, among: SkillOrigin[]) {
  if (origin.type === 'folder') return origin.folder

  if (origin.type === 'tree') return `${origin.path} in the Tree’s files`

  const named = `the Plugin “${origin.name}”`

  const shared = among.some(
    other =>
      other !== origin && other.type === 'plugin' && other.name === origin.name
  )

  return shared ? `${named} at ${origin.folder}` : named
}

function conjunction(items: string[]) {
  return new Intl.ListFormat('en', {type: 'conjunction'}).format(items)
}

function listOf(origins: SkillOrigin[], entry: SkillFolderEntry | PluginEntry) {
  const among = [originOf(entry), ...origins]

  return conjunction(origins.map(origin => whereFrom(origin, among)))
}

/** Each Skill's name, with where else the library holds one called the same. */
export function markedNames(
  library: SkillLibrary,
  entry: SkillFolderEntry | PluginEntry
) {
  return entry.skills
    .map(skill => {
      const {name} = skill
      const others = alsoIn(library, entry, skill)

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
  return entry.skills.flatMap(skill => {
    const {name} = skill
    const others = alsoIn(library, entry, skill)

    return others.length === 0
      ? []
      : [`${name} is also in ${listOf(others, entry)}.`]
  })
}

/** One sentence per Skill whose name others in the entry share, unused. */
export function leftOutSentences(entry: SkillFolderEntry | PluginEntry) {
  return entry.skills.flatMap(({name, leftOut}) => {
    const folders = conjunction(leftOut.map(folder => `“${folder}”`))

    switch (leftOut.length) {
      case 0:
        return []
      case 1:
        return [
          `The Skill in the folder ${folders} is also named “${name}”, so it isn’t used.`,
        ]
      default:
        return [
          `The Skills in the folders ${folders} are also named “${name}”, so they aren’t used.`,
        ]
    }
  })
}

/** Beside an off Skill that a Skill on in the Tree shares a name with. */
export function onInsteadLine({name, origin}: SkillOn) {
  return `Off: “${name}” from ${whereFrom(origin, [origin])} is on. Turning this one on turns that one off.`
}

export function clashLine({name, on, off}: SkillClash) {
  const both = [on, off]

  return `Only one Skill named “${name}” can be on in a Tree: the one from ${whereFrom(on, both)} is on, and the one from ${whereFrom(off, both)} is off.`
}
