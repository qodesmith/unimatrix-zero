import type {OptimisticStore} from '#modules/optimistic-store/main'
import type {AppEvent} from '@uz/contract/events'
import type {Settings} from '@uz/contract/settings'

import {createOptimisticStore} from '#modules/optimistic-store/main'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'

export type SettingsStore = OptimisticStore<Settings>

export function createSettingsStore(): SettingsStore {
  return createOptimisticStore<Settings>(DEFAULT_SETTINGS)
}

export function applySettingsEvent(settings: SettingsStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'SETTINGS_CHANGED') {
    settings.confirm(event.settings)
  }
}
