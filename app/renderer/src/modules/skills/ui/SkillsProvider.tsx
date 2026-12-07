import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applySkillsEvent, createSkillsStore} from '../library-store'
import {SkillsStoreContext} from '../use-skills'

export function SkillsProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createSkillsStore)

  useEffect(
    () => bridge().subscribe(event => applySkillsEvent(store, event)),
    [store]
  )

  return <SkillsStoreContext value={store}>{children}</SkillsStoreContext>
}
