import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applyDiskEvent, createDiskStore} from '../disk-store'
import {DiskStoreContext} from '../use-disk'

/** Above the canvas, so a dismissal outlives switching Trees. */
export function BandsProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [disk] = useState(createDiskStore)

  useEffect(
    () => bridge().subscribe(event => applyDiskEvent(disk, event)),
    [disk]
  )

  return <DiskStoreContext value={disk}>{children}</DiskStoreContext>
}
