import {useConnections} from '#modules/connections/main'

/** Every Provider set up in the app, signed in or not. */
export function useUsageProviders() {
  const {state} = useConnections()

  return state.statuses
    .filter(({status}) => status !== 'not-connected')
    .map(({provider}) => ({provider, usage: state.usage[provider]}))
}
