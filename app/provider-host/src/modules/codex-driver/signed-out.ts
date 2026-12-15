import type {AppServer} from './app-server'
import type {RunFinished} from './replies'
import type {RunFailure} from '@uz/contract/turns'

/** What an expired sign-in fails a turn as, on the pinned Codex. */
const SIGN_IN_COULD_CAUSE = new Set<RunFailure['code']>([
  'connection-lost',
  'provider-error',
])

/**
 * Codex fails a turn on an expired sign-in as a lost connection, with no typed
 * 401, and then has no account. Reading it never refreshes: that would spend
 * the rotating refresh token for nothing.
 */
export async function signedOutIf(
  server: Pick<AppServer, 'request'>,
  finished: RunFinished
): Promise<RunFinished> {
  const {failure} = finished

  if (!failure || !SIGN_IN_COULD_CAUSE.has(failure.code)) return finished

  const read = await server
    .request('account/read', {refreshToken: false})
    .catch(() => null)

  if (read?.account !== null) return finished

  return {...finished, failure: {...failure, code: 'signed-out'}}
}
