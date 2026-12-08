import type {
  FolderSkillRef,
  NamedSkill,
  OwnSkillSwitch,
  PluginEntry,
  PluginSkillRef,
  Skill,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'

import {calledAs, clashKeys} from '@uz/contract/skills'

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

export interface TreeSkillSwitches {
  folderSkills: FolderSkillRef[]
  pluginSkills: PluginSkillRef[]
  ownSkills: OwnSkillSwitch[]
}

export interface SkillOn {
  /** As the Model knows it on Codex. */
  name: string
  origin: SkillOrigin
}

function libraryOn(
  entries: (SkillFolderEntry | PluginEntry)[],
  isOn: (entry: SkillFolderEntry | PluginEntry, name: string) => boolean
) {
  return entries.flatMap(entry =>
    entry.skills
      .filter(skill => isOn(entry, skill.name))
      .map(skill => ({skill, origin: originOf(entry)}))
  )
}

/** The Skill on in the Tree that an off one shares a name with, or null. */
export function onWithItsName(
  library: SkillLibrary,
  {folderSkills, pluginSkills, ownSkills}: TreeSkillSwitches,
  skill: NamedSkill
): SkillOn | null {
  const keys = clashKeys(skill)

  const on = [
    ...libraryOn(library.folders, (entry, name) =>
      folderSkills.some(ref => ref.folderId === entry.id && ref.name === name)
    ),
    ...libraryOn(library.plugins, (entry, name) =>
      pluginSkills.some(ref => ref.pluginId === entry.id && ref.name === name)
    ),
    ...ownSkills
      .filter(own => own.on)
      .map(own => ({
        skill: own,
        origin: {type: 'tree', path: own.path} satisfies SkillOrigin,
      })),
  ]

  const found = on.find(each =>
    clashKeys(each.skill).some(key => keys.includes(key))
  )

  return found ? {name: calledAs(found.skill), origin: found.origin} : null
}

/** Only a Tree's own Skills: the library's clashes are marked by folder. */
export function ownOnWithItsName(
  ownSkills: OwnSkillSwitch[],
  skill: NamedSkill
) {
  return onWithItsName(
    {folders: [], plugins: []},
    {folderSkills: [], pluginSkills: [], ownSkills},
    skill
  )
}
