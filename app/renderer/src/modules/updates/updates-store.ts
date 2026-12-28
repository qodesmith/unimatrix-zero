import type {AppEvent} from '@uz/contract/events'
import type {AppInfo, Update, WhatsNew} from '@uz/contract/updates'

import {Store} from '@tanstack/react-store'

interface UpdatesState {
  app: AppInfo | null
  update: Update
  whatsNew: WhatsNew | null
}

export type UpdatesStore = Store<UpdatesState>

export function createUpdatesStore(): UpdatesStore {
  return new Store<UpdatesState>({
    app: null,
    update: {status: 'none'},
    whatsNew: null,
  })
}

export function applyUpdatesEvent(store: UpdatesStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT') {
    const {app, update, whatsNew} = event
    store.setState(() => ({app, update, whatsNew}))
  }

  if (event.type === 'UPDATE_CHANGED') {
    store.setState(current => ({...current, update: event.update}))
  }
}
