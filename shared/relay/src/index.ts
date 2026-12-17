import type {RelayEnv} from '#modules/relay/main'

import {handleReport} from '#modules/relay/main'

async function send(
  ...[input, init]: Parameters<typeof globalThis.fetch>
): Promise<Response> {
  // Called bare: Workers refuse a `fetch` whose `this` isn't the global.
  return fetch(input, init)
}

// oxlint-disable-next-line import/no-default-export -- the Workers runtime calls the default export's fetch
export default {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    return handleReport(request, {env, fetch: send, now: Date.now})
  },
}
