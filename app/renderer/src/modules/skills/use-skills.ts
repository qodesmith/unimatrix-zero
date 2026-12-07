import type {SkillsStore} from './library-store'
import type {Skill, SkillLibrary} from '@uz/contract/skills'

import {bridge} from '#modules/bridge/main'
import {useSelector} from '@tanstack/react-store'
import {createContext, use, useEffect} from 'react'

export const SkillsStoreContext = createContext<SkillsStore | null>(null)

function useSkillsStore() {
  const store = use(SkillsStoreContext)

  if (!store) throw new Error('Skills need <SkillsProvider> above')

  return store
}

export function useSkillFolders() {
  return useSelector(useSkillsStore(), state => state.folders)
}

export function usePlugins() {
  return useSelector(useSkillsStore(), state => state.plugins)
}

/** One per name: the first folder that has it wins. */
export function uniqueByName(folders: SkillLibrary['folders']) {
  const byName = new Map<string, Skill>()

  for (const skill of folders.flatMap(folder => folder.skills)) {
    if (!byName.has(skill.name)) byName.set(skill.name, skill)
  }

  return [...byName.values()]
}

/** Reads every library folder and Plugin again once the caller mounts. */
export function useRescan() {
  const store = useSkillsStore()

  useEffect(() => {
    async function rescan() {
      const outcome = await bridge().send({type: 'skills.rescan'})

      if (outcome.ok) store.setState(() => outcome.value)
    }

    void rescan()
  }, [store])
}
