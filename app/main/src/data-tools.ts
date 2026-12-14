import type {Attachments} from '#modules/attachments/main'
import type {Connections} from '#modules/connections/main'
import type {Database} from '#modules/database/main'
import type {DroppedFiles} from '#modules/dropped-files/main'
import type {Hub} from '#modules/hub/main'
import type {ProviderHosts} from '#modules/provider-hosts/main'
import type {SettingsStore} from '#modules/settings/main'
import type {SystemPrompts} from '#modules/system-prompts/main'
import type {Themes} from '#modules/themes/main'
import type {Desktop, TreeFiles} from '#modules/tree-files/main'
import type {Trees} from '#modules/trees/main'
import type {Turns} from '#modules/turns/main'
import type {Machine} from '#modules/vendor-programs/main'

import {
  createArchives,
  createForgetting,
  createRestore,
} from '#modules/archives/main'
import {createExports} from '#modules/exports/main'
import {createStorage} from '#modules/storage/main'
import {createSummaries} from '#modules/summaries/main'
import {signInRequestFor} from '#modules/vendor-programs/main'

function now() {
  return new Date()
}

interface DataToolsDeps {
  db: Database
  machine: Machine
  attachmentsDir: string
  trees: Trees
  turns: Turns
  treeFiles: TreeFiles
  attachments: Attachments
  hosts: ProviderHosts
  connections: Connections
  settings: SettingsStore
  systemPrompts: SystemPrompts
  themes: Themes
  desktop: Desktop
  publish: Hub['publish']
  droppedFiles: Pick<DroppedFiles, 'pathOf' | 'register'>
}

/**
 * What the user measures, frees and takes out of the app: Storage, Exports,
 * Summaries and Archives.
 */
export function createDataTools(deps: DataToolsDeps) {
  const {db, machine, turns, treeFiles, hosts, connections, desktop} = deps

  const storage = createStorage({
    db,
    userData: machine.userData,
    treeFiles,
    attachments: deps.attachments,
    hosts,
    vendorProgramFor: provider => signInRequestFor(provider, machine),
    streaming: () => turns.streaming().length > 0,
    desktop,
    onFailure: ({message}) => {
      process.stderr.write(`Storage cleanup: ${message}\n`)
    },
  })

  storage.sweepAfterLaunch()

  const exports = createExports({
    trees: deps.trees,
    turns,
    treeFiles,
    listedModels: provider => connections.models(provider),
    desktop,
    systemPromptText: id => deps.systemPrompts.sentText(id),
  })

  const forgetting = createForgetting({
    ready: provider => hosts.ready(provider),
    send: (provider, command) => hosts.send(provider, command),
    vendorProgramFor: provider => signInRequestFor(provider, machine),
  })

  return {
    forgetting,
    storage,
    exports,
    summaries: createSummaries({
      exports,
      turns,
      listedModels: provider => connections.models(provider),
      settings: deps.settings,
      hosts,
      vendorProgramFor: provider => signInRequestFor(provider, machine),
      publish: deps.publish,
      desktop,
      now,
    }),
    archives: createArchives({
      ...deps,
      userData: machine.userData,
      now,
    }),
    restore: createRestore({
      ...deps,
      droppedPath: deps.droppedFiles.pathOf,
      register: file => {
        const registered = deps.droppedFiles.register({path: file})

        return registered.ok ? registered.id : null
      },
      userData: machine.userData,
      collections: deps.trees.collections,
      storage,
      forgetSessions: sessions => forgetting.forget(sessions),
      onFailure: ({message}) => {
        process.stderr.write(`Restore: ${message}\n`)
      },
      now,
    }),
  }
}
