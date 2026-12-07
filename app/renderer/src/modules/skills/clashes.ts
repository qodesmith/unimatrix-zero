import type {
  PluginEntry,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'

import {calledAs, sameCall} from '@uz/contract/skills'

type Entry = SkillFolderEntry | PluginEntry

function originOf(entry: Entry): SkillOrigin {
  return 'namespaced' in entry
    ? {type: 'plugin', name: entry.name}
    : {type: 'folder', folder: entry.folder}
}

function calledIn(entry: Entry, name: string) {
  return 'namespaced' in entry ? calledAs(name, entry) : name
}

/** Where else the library holds a Skill the Model would call as this one. */
export function alsoIn(
  library: SkillLibrary,
  entry: Entry,
  name: string
): SkillOrigin[] {
  const called = calledIn(entry, name)

  return [...library.folders, ...library.plugins].flatMap(other =>
    other.id !== entry.id &&
    other.skills.some(skill => sameCall(calledIn(other, skill.name), called))
      ? [originOf(other)]
      : []
  )
}
