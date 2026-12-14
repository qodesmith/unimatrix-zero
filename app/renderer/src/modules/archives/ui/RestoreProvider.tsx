import type {ReactNode} from 'react'

import {bridge} from '#modules/bridge/main'
import {useEffect, useEffectEvent, useMemo, useSyncExternalStore} from 'react'

import {RestoreContext} from '../restore-context'
import {useRestore} from '../restore/use-restore'
import {
  filesOver,
  subscribeFilesDropped,
  subscribeFilesOver,
} from '../window-drop'
import {RestoreDialog} from './RestoreDialog'

/**
 * Restores an Archive dropped on the window, opened by the system, or picked in
 * Settings.
 */
export function RestoreProvider({children}: {children: ReactNode}) {
  const restore = useRestore()
  const over = useSyncExternalStore(subscribeFilesOver, filesOver)
  const dropped = useEffectEvent(restore.openDropped)
  const opened = useEffectEvent(restore.openFile)

  useEffect(() => subscribeFilesDropped(files => dropped(files)), [])

  useEffect(
    () =>
      bridge().subscribe(event => {
        if (event.type === 'ARCHIVE_OPENED') opened(event.fileId)
      }),
    []
  )

  const {pick} = restore
  const value = useMemo(() => ({pick}), [pick])

  return (
    <RestoreContext value={value}>
      {children}
      {over && restore.takesArchive && (
        <div className="pointer-events-none fixed inset-0 z-60 flex items-center justify-center bg-background/80 p-6">
          <div className="flex size-full items-center justify-center rounded-xl border-2 border-dashed border-primary text-lg font-medium">
            Drop to restore
          </div>
        </div>
      )}
      <RestoreDialog restore={restore} />
    </RestoreContext>
  )
}
