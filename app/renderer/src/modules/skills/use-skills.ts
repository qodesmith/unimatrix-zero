import type {SkillsStore} from './library-store'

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
