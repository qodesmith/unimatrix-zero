import type {AppEvent} from '@uz/contract/events'
import type {ProviderId, ProviderStatus} from '@uz/contract/providers'
import type {Tree} from '@uz/contract/trees'

import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'

type StartingState = Extract<AppEvent, {type: 'SNAPSHOT'}>

export function startingState(
  fields: Partial<Omit<StartingState, 'type'>> = {}
): StartingState {
  return {
    type: 'SNAPSHOT',
    app: {
      version: '0.0.0',
      shell: null,
      programs: {claude: '2.1.307', codex: '0.163.0', git: '2.55.0-1'},
    },
    replies: [],
    approvals: [],
    adminAsks: [],
    providers: [],
    models: {claude: [], chatgpt: []},
    usage: {claude: null, chatgpt: null},
    lastModel: null,
    signIn: null,
    settings: structuredClone(DEFAULT_SETTINGS),
    systemPrompts: {entries: structuredClone([...PRESETS])},
    themes: structuredClone(BUILT_IN_THEMES),
    mcpServers: {entries: []},
    mcpServerStatus: [],
    missingPrograms: [],
    skills: {folders: [], plugins: []},
    layout: structuredClone(DEFAULT_LAYOUT),
    disk: {level: 'ok'},
    crash: null,
    update: {status: 'none'},
    whatsNew: null,
    ...fields,
  }
}

export const TREE_SAVED_AT = '2026-10-19T12:00:00.000Z'

export function savedTree(fields: Partial<Tree> = {}): Tree {
  return {
    id: crypto.randomUUID(),
    title: null,
    firstLine: null,
    createdAt: TREE_SAVED_AT,
    lastActiveAt: TREE_SAVED_AT,
    unseenFailure: false,
    collectionId: null,
    systemPrompt: {id: crypto.randomUUID(), text: ''},
    tools: {...DEFAULT_TREE_TOOLS},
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

export function providerStatus(
  provider: ProviderId,
  fields: Partial<Omit<ProviderStatus, 'provider'>> = {}
): ProviderStatus {
  return {
    provider,
    status: 'ready',
    account: null,
    capabilities:
      fields.status === 'not-connected' ? null : {...CAPABILITIES[provider]},
    sandbox: null,
    signedOutBy: null,
    program: null,
    ...fields,
  }
}
