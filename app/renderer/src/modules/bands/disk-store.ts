import type {AppEvent} from '@uz/contract/events'
import type {DiskSpace} from '@uz/contract/storage'

import {Store} from '@tanstack/react-store'

export interface DiskState {
  space: DiskSpace
  /** Lasts until the level leaves 'low', so a later low disk shows again. */
  lowDismissed: boolean
}

export type DiskStore = Store<DiskState>

export function createDiskStore(): DiskStore {
  return new Store<DiskState>({space: {level: 'ok'}, lowDismissed: false})
}

export function applyDiskEvent(store: DiskStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'DISK_SPACE_CHANGED') {
    store.setState(current => ({
      space: event.disk,
      lowDismissed: current.lowDismissed && event.disk.level === 'low',
    }))
  }
}

export function dismissLowDisk(store: DiskStore) {
  store.setState(current =>
    current.space.level === 'low' ? {...current, lowDismissed: true} : current
  )
}
