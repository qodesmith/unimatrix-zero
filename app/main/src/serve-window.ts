import type {DevRun} from '#modules/dev/main'

import {proxyDevServer, serveBundle} from '#modules/app-protocol/main'
import {protocol} from 'electron'

export function serveWindow(dev: DevRun | null, rendererDist: string) {
  return dev
    ? proxyDevServer(protocol, {
        port: dev.vitePort,
        scriptNonce: dev.scriptNonce,
      })
    : serveBundle(protocol, rendererDist)
}
