import type {AdditionEvent} from './machine'
import type {
  McpDropped,
  McpImportSource,
  McpServerDraft,
  McpServerEntry,
} from '@uz/contract/mcp-servers'

import {bridge} from '#modules/bridge/main'
import {useStateMachine} from '#modules/state-machine/main'
import {useRef} from 'react'

import {addServers, importServers} from './actions'
import {additionTransition, initialAddition} from './machine'

type OnAdded = (entries: McpServerEntry[], dropped: McpDropped[]) => void

/** Each add action, by hand or imported, from its first click to its toast. */
export function useAddition(onAdded: OnAdded) {
  const [state, send] = useStateMachine({
    transition: additionTransition,
    initial: initialAddition,
  })

  // The async effects send later, so they read the newest state here.
  const latest = useRef(state)

  function dispatch(event: AdditionEvent) {
    const next = additionTransition(latest.current, event)

    if (next === latest.current) return

    latest.current = next
    send(event)

    if (next.status === 'importing') {
      const {from} = next

      void importServers({
        run: async () => bridge().send({type: 'mcp-server.import', from}),
        send: dispatch,
      })
    }

    if (next.status === 'adding') {
      const {servers} = next

      void addServers({
        run: async () => bridge().send({type: 'mcp-server.add', servers}),
        send: dispatch,
        onAdded: entries => onAdded(entries, next.dropped),
      })
    }
  }

  return {
    state,
    add: () => dispatch({type: 'addClicked'}),
    importFrom: (from: McpImportSource) =>
      dispatch({type: 'importClicked', from}),
    submit: (draft: McpServerDraft) => dispatch({type: 'drafted', draft}),
    confirm: () => dispatch({type: 'confirmed'}),
    cancel: () => dispatch({type: 'canceled'}),
  }
}
