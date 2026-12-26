import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'

import {fakeBridge, refusedWith, startingState} from '#modules/test-main/main'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'

interface FakeMainOptions {
  settings?: Partial<Settings>
  trees?: Tree[]
  refusesSettings?: boolean
}

export function fakeMain(options: FakeMainOptions = {}) {
  const settings: Settings = {...DEFAULT_SETTINGS, ...options.settings}
  const trees = options.trees ?? []

  return fakeBridge({
    greeting: () => startingState({settings: {...settings}}),
    answers: {
      'settings.update': ({changes}) => {
        if (options.refusesSettings) return refusedWith('Refused')

        Object.assign(settings, changes)

        return {ok: true, value: {...settings}}
      },
      'skills.rescan': () => ({ok: true, value: {folders: [], plugins: []}}),
      'tree.own-skills': () => ({ok: true, value: {skills: []}}),
      'tree.set-tools': ({treeId, changes}) => {
        const found = trees.find(tree => tree.id === treeId)

        if (!found) {
          return {ok: false, error: {code: 'not-found', message: 'Gone'}}
        }

        return {
          ok: true,
          value: {...found, tools: {...found.tools, ...changes}},
        }
      },
    },
  })
}
