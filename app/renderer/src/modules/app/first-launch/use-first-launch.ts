import {anyConnected, useConnectionsState} from '#modules/connections/main'
import {useStateMachine} from '#modules/state-machine/main'

import {startChatting} from './actions'
import {firstLaunchTransition, initialFirstLaunch} from './machine'

export function useFirstLaunch(createTree: () => Promise<void>) {
  const loaded = useConnectionsState(state => state.loaded)
  const connected = useConnectionsState(anyConnected)

  const [firstLaunch, send] = useStateMachine({
    transition: firstLaunchTransition,
    initial: initialFirstLaunch,
  })

  if (firstLaunch.status === 'loading' && loaded) {
    send({type: 'loaded', anyConnected: connected})
  }

  function start() {
    if (
      firstLaunchTransition(firstLaunch, {type: 'startAsked'}) === firstLaunch
    ) {
      return
    }

    send({type: 'startAsked'})
    void startChatting({createTree, send})
  }

  return {status: firstLaunch.status, start}
}
