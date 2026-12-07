import type {AppEvent} from '@uz/contract/events'
import type {SkillLibrary} from '@uz/contract/skills'

import {Store} from '@tanstack/react-store'

export type SkillsStore = Store<SkillLibrary>

export function createSkillsStore(): SkillsStore {
  return new Store<SkillLibrary>({folders: [], plugins: []})
}

export function applySkillsEvent(store: SkillsStore, event: AppEvent) {
  if (event.type === 'SNAPSHOT' || event.type === 'SKILLS_CHANGED') {
    store.setState(() => event.skills)
  }
}
