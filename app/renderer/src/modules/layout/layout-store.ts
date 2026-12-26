import type {OptimisticStore} from '#modules/optimistic-store/main'
import type {AppEvent} from '@uz/contract/events'
import type {Layout} from '@uz/contract/layout'

import {createOptimisticStore} from '#modules/optimistic-store/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'

export type LayoutStore = OptimisticStore<Layout>

export function createLayoutStore(): LayoutStore {
  return createOptimisticStore<Layout>(DEFAULT_LAYOUT)
}

export function applyLayoutEvent(layout: LayoutStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'LAYOUT_CHANGED') {
    layout.confirm(event.layout)
  }
}
