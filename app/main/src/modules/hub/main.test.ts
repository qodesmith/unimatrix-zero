import type {AppEvent} from '@uz/contract/events'

import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {expect, it} from 'vitest'

import {createHub} from './main'

const tree = {
  id: '01a16096-00ad-7d3b-8205-6b76ddc26ce0',
  title: null,
  collectionId: null,
  firstLine: null,
  createdAt: '2026-10-19T12:00:00.000Z',
  lastActiveAt: '2026-10-19T12:00:00.000Z',
  unseenFailure: false,
  systemPrompt: {id: '01a16096-00ad-7d3b-8205-6b76ddc26ce1', text: ''},
  tools: DEFAULT_TREE_TOOLS,
  mcpServerIds: [],
  folderSkills: [],
  pluginSkills: [],
  wholePluginIds: [],
  ownSkills: [],
  setupCommand: null,
  permissionMode: null,
  grants: [],
  linkedFolder: null,
}

function setUp() {
  return createHub(() => ({
    type: 'SNAPSHOT',
    app: {
      version: '1.0.0',
      shell: null,
      programs: {claude: '', codex: '', git: ''},
    },
    replies: [],
    approvals: [],
    adminAsks: [],
    providers: [],
    models: {claude: [], chatgpt: []},
    usage: {claude: null, chatgpt: null},
    lastModel: null,
    signIn: null,
    settings: DEFAULT_SETTINGS,
    systemPrompts: {entries: []},
    themes: [],
    mcpServers: {entries: []},
    mcpServerStatus: [],
    missingPrograms: [],
    skills: {folders: [], plugins: []},
    layout: DEFAULT_LAYOUT,
    disk: {level: 'ok'},
    crash: null,
    update: {status: 'none'},
    whatsNew: null,
  }))
}

function recorder() {
  const received: AppEvent[] = []

  return {received, send: (event: AppEvent) => received.push(event)}
}

it('sends a SNAPSHOT on connect, then only what is published after it', () => {
  const hub = setUp()
  const window = recorder()

  hub.publish({type: 'TREE_CREATED', tree})
  hub.connect(1, window.send)
  hub.publish({type: 'TREE_CHANGED', tree: {...tree, title: 'Later'}})

  expect(window.received.map(event => event.type)).toEqual([
    'SNAPSHOT',
    'TREE_CHANGED',
  ])
})

it('replaces a reloaded window’s connection rather than doubling its events', () => {
  const hub = setUp()
  const beforeReload = recorder()
  const afterReload = recorder()

  hub.connect(1, beforeReload.send)
  hub.connect(1, afterReload.send)
  hub.publish({type: 'TREE_CREATED', tree})

  expect(beforeReload.received.map(event => event.type)).toEqual(['SNAPSHOT'])
  expect(afterReload.received.map(event => event.type)).toEqual([
    'SNAPSHOT',
    'TREE_CREATED',
  ])
})

it('says whether any window was there to get what it published', () => {
  const hub = setUp()

  expect(hub.publish({type: 'TREE_CREATED', tree})).toBe(false)

  hub.connect(1, recorder().send)

  expect(hub.publish({type: 'TREE_CREATED', tree})).toBe(true)

  hub.disconnect(1)

  expect(hub.publish({type: 'TREE_CREATED', tree})).toBe(false)
})
