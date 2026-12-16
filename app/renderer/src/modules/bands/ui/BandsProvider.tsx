import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useState} from 'react'

import {applyCrashEvent, createCrashStore} from '../crash-store'
import {applyDiskEvent, createDiskStore} from '../disk-store'
import {CrashStoreContext} from '../use-crash'
import {DiskStoreContext} from '../use-disk'

/** Above the canvas, so a dismissal outlives switching Trees. */
export function BandsProvider({children}: {children: ReactNode}) {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [disk] = useState(createDiskStore)
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [crash] = useState(createCrashStore)

  useEffect(
    () =>
      bridge().subscribe(event => {
        applyDiskEvent(disk, event)
        applyCrashEvent(crash, event)
      }),
    [disk, crash]
  )

  return (
    <DiskStoreContext value={disk}>
      <CrashStoreContext value={crash}>{children}</CrashStoreContext>
    </DiskStoreContext>
  )
}
