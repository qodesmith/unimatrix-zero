import type {Bridge} from '@uz/contract/bridge'
import type {IpcRendererEvent} from 'electron'

import {BRIDGE_CHANNELS} from '@uz/contract/bridge'
import {EventSchema} from '@uz/contract/events'
import {contextBridge, ipcRenderer, webUtils} from 'electron'

import {createEventFeed} from './event-feed'

const feed = createEventFeed(() => ipcRenderer.send(BRIDGE_CHANNELS.subscribe))

ipcRenderer.on(
  BRIDGE_CHANNELS.event,
  (
    _event: IpcRendererEvent,
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the IPC boundary: EventSchema parses it below
    payload: unknown
  ) => feed.deliver(EventSchema.parse(payload))
)

const uz: Bridge = {
  send: async command => ipcRenderer.invoke(BRIDGE_CHANNELS.command, command),

  subscribe: feed.subscribe,

  registerDroppedFile: async file =>
    ipcRenderer.invoke(BRIDGE_CHANNELS.droppedFile, {
      path: webUtils.getPathForFile(file),
    }),
}

contextBridge.exposeInMainWorld('uz', uz)
