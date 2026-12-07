import type {Transitions} from '#modules/state-machine/main'
import type {PluginFound} from '@uz/contract/skills'

import {machine} from '#modules/state-machine/main'

export type PluginAdditionState =
  | {status: 'idle'}
  | {status: 'failed'; error: string}
  | {status: 'reading'}
  | {status: 'reviewing'; found: PluginFound}
  /** `reviewed`: whether the review screen is open, and shows a refusal. */
  | {status: 'adding'; found: PluginFound; reviewed: boolean}
  | {status: 'refused'; found: PluginFound; error: string}

export type PluginAdditionEvent =
  | {type: 'addClicked'}
  | {type: 'read'; found: PluginFound | null}
  | {type: 'readRefused'; error: string}
  | {type: 'confirmed'}
  | {type: 'canceled'}
  | {type: 'added'}
  | {type: 'refused'; error: string}

export const initialPluginAddition: PluginAdditionState = {status: 'idle'}

function hasLocalServer(found: PluginFound) {
  return found.mcpServers.some(server => server.transport.type === 'stdio')
}

const start = {
  addClicked: (): PluginAdditionState => ({status: 'reading'}),
}

const transitions = {
  idle: start,
  failed: start,
  reading: {
    read: (_, {found}) => {
      if (found === null) return initialPluginAddition

      return hasLocalServer(found)
        ? {status: 'reviewing', found}
        : {status: 'adding', found, reviewed: false}
    },
    readRefused: (_, {error}) => ({status: 'failed', error}),
  },
  reviewing: {
    confirmed: ({found}) => ({status: 'adding', found, reviewed: true}),
    canceled: () => initialPluginAddition,
  },
  adding: {
    added: () => initialPluginAddition,
    refused: ({found, reviewed}, {error}) =>
      reviewed ? {status: 'refused', found, error} : {status: 'failed', error},
  },
  refused: {
    confirmed: ({found}) => ({status: 'adding', found, reviewed: true}),
    canceled: () => initialPluginAddition,
  },
} satisfies Transitions<PluginAdditionState, PluginAdditionEvent>

export const pluginAdditionTransition = machine<
  PluginAdditionState,
  PluginAdditionEvent
>(transitions)
