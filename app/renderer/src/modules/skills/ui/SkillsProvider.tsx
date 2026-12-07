import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'
import {toast} from 'sonner'

import {applySkillsEvent, createSkillsStore} from '../library-store'
import {SkillsStoreContext} from '../use-skills'
import {clashLine, newPartLine} from '../words'

export function SkillsProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [store] = useState(createSkillsStore)

  useEffect(
    () =>
      bridge().subscribe(event => {
        applySkillsEvent(store, event)

        if (event.type === 'SKILLS_CHANGED') {
          for (const clash of event.clashes) toast(clashLine(clash))

          for (const part of event.newParts) toast(newPartLine(part))
        }
      }),
    [store]
  )

  return <SkillsStoreContext value={store}>{children}</SkillsStoreContext>
}
