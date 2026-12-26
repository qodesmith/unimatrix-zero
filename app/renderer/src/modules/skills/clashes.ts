import type {
  NamedSkill,
  OwnSkillSwitch,
  PluginEntry,
  Skill,
  SkillFolderEntry,
  SkillLibrary,
  SkillOrigin,
} from '@uz/contract/skills'
import type {Tree} from '@uz/contract/trees'

import {calledAs, clashKeys} from '@uz/contract/skills'

type Entry = SkillFolderEntry | PluginEntry

export function originOf(entry: Entry): SkillOrigin {
  return 'mcpServers' in entry
    ? {type: 'plugin', name: entry.name, folder: entry.folder}
    : {type: 'folder', folder: entry.folder}
}

type EntriesByKey = ReadonlyMap<string, ReadonlySet<Entry>>

/** By library, which the store replaces rather than changes. */
const entriesByKey = new WeakMap<SkillLibrary, EntriesByKey>()

function entriesByKeyOf(library: SkillLibrary): EntriesByKey {
  const known = entriesByKey.get(library)

  if (known) return known

  const byKey = new Map<string, Set<Entry>>()

  for (const entry of [...library.folders, ...library.plugins]) {
    for (const key of entry.skills.flatMap(clashKeys)) {
      const entries = byKey.get(key) ?? new Set()
      byKey.set(key, entries.add(entry))
    }
  }

  entriesByKey.set(library, byKey)

  return byKey
}

export function alsoIn(
  library: SkillLibrary,
  entry: Entry,
  skill: Skill
): SkillOrigin[] {
  const byKey = entriesByKeyOf(library)

  const holders = clashKeys(skill).map(key => byKey.get(key))

  function shares(other: Entry) {
    return other.id !== entry.id && holders.some(entries => entries?.has(other))
  }

  return [...library.folders, ...library.plugins].flatMap(other =>
    shares(other) ? [originOf(other)] : []
  )
}

export type TreeSkillSwitches = Pick<
  Tree,
  'folderSkills' | 'pluginSkills' | 'ownSkills'
>

export interface SkillOn {
  name: string
  origin: SkillOrigin
}

function libraryOn(
  entries: Entry[],
  isOn: (entry: Entry, name: string) => boolean
) {
  return entries.flatMap(entry =>
    entry.skills
      .filter(skill => isOn(entry, skill.name))
      .map(skill => ({skill, origin: originOf(entry)}))
  )
}

export function onWithItsName(
  library: SkillLibrary,
  {folderSkills, pluginSkills, ownSkills}: TreeSkillSwitches,
  skill: NamedSkill
): SkillOn | null {
  const keys = clashKeys(skill)
  const byKey = entriesByKeyOf(library)
  const holders = new Set(keys.flatMap(key => [...(byKey.get(key) ?? [])]))
  const folders = library.folders.filter(entry => holders.has(entry))
  const plugins = library.plugins.filter(entry => holders.has(entry))

  const on = [
    ...libraryOn(folders, (entry, name) =>
      folderSkills.some(ref => ref.folderId === entry.id && ref.name === name)
    ),
    ...libraryOn(plugins, (entry, name) =>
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

const noLibrary: SkillLibrary = {folders: [], plugins: []}

export function ownOnWithItsName(
  ownSkills: OwnSkillSwitch[],
  skill: NamedSkill
) {
  return onWithItsName(
    noLibrary,
    {folderSkills: [], pluginSkills: [], ownSkills},
    skill
  )
}
