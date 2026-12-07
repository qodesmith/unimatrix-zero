import type {PluginAdditionEvent} from './machine'
import type {PluginEntry} from '@uz/contract/skills'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'
import {useRef} from 'react'

import {addPlugin, readPlugin} from './actions'
import {initialPluginAddition, pluginAdditionTransition} from './machine'

export function usePluginAddition(onAdded: (entry: PluginEntry) => void) {
  const [state, send] = useStateMachine({
    transition: pluginAdditionTransition,
    initial: initialPluginAddition,
  })

  // The async effects send later, so they read the newest state here.
  const latest = useRef(state)

  function dispatch(event: PluginAdditionEvent) {
    const next = pluginAdditionTransition(latest.current, event)

    if (next === latest.current) return

    latest.current = next
    send(event)

    if (next.status === 'reading') {
      void readPlugin({
        run: async () => bridge().send({type: 'plugin.read'}),
        send: dispatch,
      })
    }

    if (next.status === 'adding') {
      const {folder} = next.found

      void addPlugin({
        run: async () => bridge().send({type: 'plugin.add', folder}),
        send: dispatch,
        onAdded,
      })
    }
  }

  return {
    state,
    add: () => dispatch({type: 'addClicked'}),
    confirm: () => dispatch({type: 'confirmed'}),
    cancel: () => dispatch({type: 'canceled'}),
  }
}
