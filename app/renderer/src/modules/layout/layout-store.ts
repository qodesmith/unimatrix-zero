import type {CommandOutcome} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Layout, LayoutUpdate} from '@uz/contract/layout'

import {Store} from '@tanstack/react-store'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'

export type LayoutStore = Store<Layout>

export function createLayoutStore(): LayoutStore {
  return new Store<Layout>(DEFAULT_LAYOUT)
}

export function applyLayoutEvent(store: LayoutStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'LAYOUT_CHANGED') {
    store.setState(() => event.layout)
  }
}

export async function updateLayout(
  store: LayoutStore,
  changes: LayoutUpdate,
  save: (changes: LayoutUpdate) => Promise<CommandOutcome<'layout.update'>>
) {
  const before = store.state
  store.setState(current => ({...current, ...changes}))

  const outcome = await save(changes)

  store.setState(() => (outcome.ok ? outcome.value : before))
}
