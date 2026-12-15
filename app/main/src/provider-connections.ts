import type {Database} from '#modules/database/main'
import type {ProviderHosts} from '#modules/provider-hosts/main'
import type {Turns} from '#modules/turns/main'
import type {Machine} from '#modules/vendor-programs/main'
import type {AppEvent} from '@uz/contract/events'
import type {ProviderId} from '@uz/contract/providers'

import {createConnections} from '#modules/connections/main'
import {fakeDownload} from '#modules/dev/main'
import {
  deleteKeychainItem,
  downloadAgain,
  removeProviderFiles,
  signInRequestFor,
} from '#modules/vendor-programs/main'
import {openLink} from '#modules/window/main'

interface ProviderConnectionsOptions {
  db: Database
  hosts: ProviderHosts
  turns: Pick<Turns, 'runningOn' | 'stopAllOn'>
  machine: Machine
  /** The fake Provider has no vendor program to download or sign in with. */
  fakeProvider: boolean
  publish: (event: AppEvent) => void
  onReady: (provider: ProviderId) => void
}

export function createProviderConnections({
  db,
  hosts,
  turns,
  machine,
  fakeProvider,
  publish,
  onReady,
}: ProviderConnectionsOptions) {
  return createConnections({
    db,
    hosts,
    replies: {
      runningOn: provider => turns.runningOn(provider),
      stopAllOn: (provider, why) => turns.stopAllOn(provider, why),
    },
    removeFiles: async provider =>
      removeProviderFiles(provider, machine, deleteKeychainItem),
    downloadProgram: (provider, signal) =>
      fakeProvider
        ? fakeDownload(signal)
        : downloadAgain(signInRequestFor(provider, machine).program, signal),
    publish,
    requestFor: provider => {
      const request = signInRequestFor(provider, machine)

      return request.program || fakeProvider ? request : null
    },
    openExternal: openLink,
    now: () => new Date(),
    onReady,
  })
}
