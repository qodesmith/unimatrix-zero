import type {
  FolderSkillRef,
  PluginEntry,
  PluginSkillRef,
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

export function keyIn(entry: Entry, name: string) {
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

/** The clash keys of the Skills on in a Tree. */
export function keysOn(
  library: SkillLibrary,
  {
    folderSkills,
    pluginSkills,
  }: {folderSkills: FolderSkillRef[]; pluginSkills: PluginSkillRef[]}
) {
  return new Set([
    ...folderSkills.map(ref => clashKey(ref.name, null)),
    ...pluginSkills.flatMap(ref => {
      const plugin = library.plugins.find(each => each.id === ref.pluginId)

      return plugin ? [keyIn(plugin, ref.name)] : []
    }),
  ])
}
