import type {
  PluginEntry,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'

import {clashKey} from '@uz/contract/skills'

type Entry = SkillFolderEntry | PluginEntry

export function originOf(entry: Entry): SkillOrigin {
  return 'namespaced' in entry
    ? {type: 'plugin', name: entry.name, folder: entry.folder}
    : {type: 'folder', folder: entry.folder}
}

function keyIn(entry: Entry, name: string) {
  return clashKey(name, 'namespaced' in entry ? entry : null)
}

/** Where else the library holds a Skill that can't be on with this one. */
export function alsoIn(
  library: SkillLibrary,
  entry: Entry,
  name: string
): SkillOrigin[] {
  const key = keyIn(entry, name)

  return [...library.folders, ...library.plugins].flatMap(other =>
    other.id !== entry.id &&
    other.skills.some(skill => keyIn(other, skill.name) === key)
      ? [originOf(other)]
      : []
  )
}
