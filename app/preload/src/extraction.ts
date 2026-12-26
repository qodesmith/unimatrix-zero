import {ipcRenderer} from 'electron'

import {EXTRACTION_PORT_MESSAGE} from './extraction-port'

ipcRenderer.once(EXTRACTION_PORT_MESSAGE, event => {
  globalThis.postMessage(
    EXTRACTION_PORT_MESSAGE,
    globalThis.location.origin,
    event.ports
  )
})
