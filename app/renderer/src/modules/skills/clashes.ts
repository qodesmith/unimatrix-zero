import type {
  PluginEntry,
  Skill,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'

import {clashKeys} from '@uz/contract/skills'

type Entry = SkillFolderEntry | PluginEntry

export function originOf(entry: Entry): SkillOrigin {
  return 'mcpServers' in entry
    ? {type: 'plugin', name: entry.name, folder: entry.folder}
    : {type: 'folder', folder: entry.folder}
}

/** Where else the library holds a Skill that can't be on with this one. */
export function alsoIn(
  library: SkillLibrary,
  entry: Entry,
  skill: Skill
): SkillOrigin[] {
  const keys = clashKeys(skill)

  return [...library.folders, ...library.plugins].flatMap(other =>
    other.id !== entry.id &&
    other.skills.some(each => clashKeys(each).some(key => keys.includes(key)))
      ? [originOf(other)]
      : []
  )
}
