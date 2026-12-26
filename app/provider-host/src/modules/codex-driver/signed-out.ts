import type {AppServer} from './app-server'
import type {RunFinished} from './replies'
import type {RunFailure} from '@uz/contract/turns'

const EXPIRED_SIGN_IN_FAILS_AS = new Set<RunFailure['code']>([
  'connection-lost',
  'provider-error',
])

export async function signedOutIf(
  server: Pick<AppServer, 'request'>,
  finished: RunFinished
): Promise<RunFinished> {
  const {failure} = finished

  if (!failure || !EXPIRED_SIGN_IN_FAILS_AS.has(failure.code)) return finished

  const read = await server
    .request('account/read', {refreshToken: false})
    .catch(() => null)

  if (read?.account !== null) return finished

  return {...finished, failure: {...failure, code: 'signed-out'}}
}
