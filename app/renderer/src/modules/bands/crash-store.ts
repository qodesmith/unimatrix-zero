import type {Crash} from '@uz/contract/diagnostics'
import type {AppEvent} from '@uz/contract/events'

import {Store} from '@tanstack/react-store'

export type CrashStore = Store<Crash | null>

export function createCrashStore(): CrashStore {
  return new Store<Crash | null>(null)
}

export function applyCrashEvent(store: CrashStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'CRASH_CHANGED') {
    store.setState(() => event.crash)
  }
}
