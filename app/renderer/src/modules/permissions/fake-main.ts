import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Layout} from '@uz/contract/layout'
import type {ProviderStatus} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'
import type {Tree} from '@uz/contract/trees'

import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'

export function savedTree(fields: Partial<Tree> = {}): Tree {
  return {
    id: crypto.randomUUID(),
    title: null,
    firstLine: null,
    createdAt: '2026-10-19T12:00:00.000Z',
    lastActiveAt: '2026-10-19T12:00:00.000Z',
    unseenFailure: false,
    collectionId: null,
    systemPrompt: {id: crypto.randomUUID(), text: ''},
    tools: DEFAULT_TREE_TOOLS,
    mcpServerIds: [],
    folderSkills: [],
    pluginSkills: [],
    wholePluginIds: [],
    ownSkills: [],
    setupCommand: null,
    linkedFolder: null,
    permissionMode: null,
    grants: [],
    ...fields,
  }
}

interface FakeMainOptions {
  settings?: Partial<Settings>
  refusesSettings?: boolean
  providers?: ProviderStatus[]
  layout?: Partial<Layout>
}

export function fakeMain(options: FakeMainOptions = {}) {
  const settings: Settings = {...DEFAULT_SETTINGS, ...options.settings}
  const layout: Layout = {...DEFAULT_LAYOUT, ...options.layout}
  const sent: Command[] = []
  const listeners: ((event: AppEvent) => void)[] = []

  function answer(command: Command): CommandOutcome<CommandType> {
    if (command.type === 'trees.use-global-permission-mode') {
      return {ok: true, value: {}}
    }

    if (command.type === 'layout.update') {
      Object.assign(layout, command.changes)

      return {ok: true, value: {...layout}}
    }

    if (command.type !== 'settings.update') throw new Error('Not faked')

    if (options.refusesSettings) {
      return {ok: false, error: {code: 'handler-failed', message: 'Refused'}}
    }

    Object.assign(settings, command.changes)

    return {ok: true, value: {...settings}}
  }

  async function send(command: Command) {
    sent.push(command)

    return answer(command)
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a test fake: each answer matches its command by hand
    send: send as Bridge['send'],
    subscribe: (listener: (event: AppEvent) => void) => {
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: [],
        approvals: [],
        adminAsks: [],
        providers: options.providers ?? [],
        models: {claude: [], chatgpt: []},
        usage: {claude: null, chatgpt: null},
        lastModel: null,
        signIn: null,
        settings: {...settings},
        systemPrompts: {entries: []},
        mcpServers: {entries: []},
        mcpServerStatus: [],
        missingPrograms: [],
        skills: {folders: [], plugins: []},
        disk: {level: 'ok'},
        crash: null,
        layout: {...layout},
        themes: BUILT_IN_THEMES,
      })
      listeners.push(listener)

      return () => {
        listeners.splice(listeners.indexOf(listener), 1)
      }
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  function emit(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  return {...bridge, sent, emit}
}
