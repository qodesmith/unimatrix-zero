import type {Layout} from '@uz/contract/layout'
import type {ProviderStatus} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'

import {fakeBridge, refusedWith, startingState} from '#modules/test-main/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'

interface FakeMainOptions {
  settings?: Partial<Settings>
  refusesSettings?: boolean
  providers?: ProviderStatus[]
  layout?: Partial<Layout>
}

export function fakeMain(options: FakeMainOptions = {}) {
  const settings: Settings = {...DEFAULT_SETTINGS, ...options.settings}
  const layout: Layout = {...DEFAULT_LAYOUT, ...options.layout}

  return fakeBridge({
    greeting: () =>
      startingState({
        providers: options.providers ?? [],
        settings: {...settings},
        layout: {...layout},
      }),
    answers: {
      'trees.use-global-permission-mode': () => ({ok: true, value: {}}),
      'layout.update': ({changes}) => {
        Object.assign(layout, changes)

        return {ok: true, value: {...layout}}
      },
      'settings.update': ({changes}) => {
        if (options.refusesSettings) return refusedWith('Refused')

        Object.assign(settings, changes)

        return {ok: true, value: {...settings}}
      },
    },
  })
}
