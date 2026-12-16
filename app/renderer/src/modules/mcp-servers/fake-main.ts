import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {
  McpImportResult,
  McpImportSource,
  McpMissingProgram,
  McpServerDraft,
  McpServerEntry,
} from '@uz/contract/mcp-servers'
import type {McpServerStatus, ProviderStatus} from '@uz/contract/providers'

import {CAPABILITIES} from '#modules/test-providers/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {newMcpServerId} from '@uz/contract/mcp-servers'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'

export function webEntry(fields: Partial<McpServerEntry> = {}): McpServerEntry {
  return {
    id: 'calendar',
    name: 'Calendar',
    transport: {type: 'http', url: 'https://example.com/mcp', headers: {}},
    onInNewTrees: true,
    ...fields,
  }
}

export function localEntry(
  fields: Partial<McpServerEntry> = {}
): McpServerEntry {
  return {
    id: 'files',
    name: 'Files',
    transport: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'files-server'],
      env: {},
    },
    onInNewTrees: true,
    ...fields,
  }
}

interface Saved {
  entries?: McpServerEntry[]
  status?: McpServerStatus[]
  providers?: ProviderStatus[]
  missingPrograms?: McpMissingProgram[]
  imports?: Partial<Record<McpImportSource, McpImportResult>>
  refuses?: CommandType[]
}

type SignInOutcome = CommandOutcome<'mcp-server.sign-in'>

const BOTH_KNOWN: ProviderStatus[] = [
  {
    provider: 'claude',
    status: 'ready',
    account: null,
    capabilities: CAPABILITIES.claude,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
  {
    provider: 'chatgpt',
    status: 'ready',
    account: null,
    capabilities: CAPABILITIES.chatgpt,
    sandbox: null,
    signedOutBy: null,
    program: null,
  },
]

export function fakeMain(saved: Saved = {}) {
  const entries = [...(saved.entries ?? [])]
  let status = [...(saved.status ?? [])]
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()
  let finishSignIn: ((outcome: SignInOutcome) => void) | null = null

  function publish(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  function changed() {
    publish({
      type: 'MCP_SERVERS_CHANGED',
      mcpServers: {entries: structuredClone(entries)},
      mcpServerStatus: [...status],
      missingPrograms: [...(saved.missingPrograms ?? [])],
    })
  }

  function forgetStatus(id: string) {
    status = status.filter(known => known.serverId !== id)
  }

  function entryAt(id: string) {
    const index = entries.findIndex(entry => entry.id === id)

    if (index === -1) throw new Error(`No entry ${id}`)

    return index
  }

  function change(id: string, changes: Partial<McpServerEntry>) {
    const entry = entries[entryAt(id)]

    if (!entry) throw new Error(`No entry ${id}`)

    Object.assign(entry, changes)
    changed()

    return {...entry}
  }

  function add(servers: McpServerDraft[]) {
    const added = servers.map(server => {
      const taken = new Set(entries.map(entry => entry.id))

      const entry = {
        ...server,
        id: newMcpServerId(server.name, taken),
        onInNewTrees: true,
      }

      entries.push(entry)

      return entry
    })

    changed()

    return added
  }

  function answer(command: Command): CommandOutcome<CommandType> {
    if (command.type === 'mcp-server.add') {
      return {ok: true, value: {entries: add(command.servers)}}
    }

    if (command.type === 'mcp-server.update') {
      const {id, name, transport} = command
      const before = entries[entryAt(id)]?.transport

      if (JSON.stringify(before) !== JSON.stringify(transport)) forgetStatus(id)

      return {ok: true, value: change(id, {name, transport})}
    }

    if (command.type === 'mcp-server.set-on-in-new-trees') {
      return {ok: true, value: change(command.id, {onInNewTrees: command.on})}
    }

    if (command.type === 'mcp-server.delete') {
      entries.splice(entryAt(command.id), 1)
      forgetStatus(command.id)
      changed()

      return {ok: true, value: {}}
    }

    if (command.type !== 'mcp-server.import') {
      throw new Error(`Not faked: ${command.type}`)
    }

    const nothing = {servers: [], dropped: [], file: null}

    return {ok: true, value: saved.imports?.[command.from] ?? nothing}
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a test fake: each answer matches its command by hand
    send: (async (command: Command) => {
      sent.push(command)

      if (saved.refuses?.includes(command.type)) {
        return {
          ok: false,
          error: {code: 'handler-failed', message: 'The disk is full.'},
        }
      }

      if (command.type === 'mcp-server.sign-in') {
        return new Promise<SignInOutcome>(resolve => {
          finishSignIn = resolve
        })
      }

      if (command.type === 'mcp-server.cancel-sign-in') {
        finishSignIn?.({
          ok: false,
          error: {code: 'handler-failed', message: 'Sign-in canceled.'},
        })

        return {ok: true, value: {}}
      }

      if (command.type === 'tree.set-mcp-server') return {ok: true, value: {}}

      return answer(command)
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.add(listener)
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: [],
        approvals: [],
        adminAsks: [],
        providers: saved.providers ?? BOTH_KNOWN,
        models: {claude: [], chatgpt: []},
        usage: {claude: null, chatgpt: null},
        lastModel: null,
        signIn: null,
        settings: {...DEFAULT_SETTINGS},
        systemPrompts: {entries: [...PRESETS]},
        mcpServers: {entries: structuredClone(entries)},
        mcpServerStatus: [...status],
        missingPrograms: [...(saved.missingPrograms ?? [])],
        skills: {folders: [], plugins: []},
        disk: {level: 'ok'},
        crash: null,
        layout: DEFAULT_LAYOUT,
        themes: BUILT_IN_THEMES,
      })

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async () => ({ok: true, id: crypto.randomUUID()}),
  }

  return {
    ...bridge,
    sent,
    publish,
    finishSignIn: (outcome: SignInOutcome) => finishSignIn?.(outcome),
  }
}
