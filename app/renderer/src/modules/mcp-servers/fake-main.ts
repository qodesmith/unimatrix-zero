import type {CommandOutcome, CommandType} from '@uz/contract/commands'
import type {
  McpImportResult,
  McpImportSource,
  McpMissingProgram,
  McpServerDraft,
  McpServerEntry,
} from '@uz/contract/mcp-servers'
import type {McpServerStatus, ProviderStatus} from '@uz/contract/providers'

import {
  fakeBridge,
  providerStatus,
  refusedWith,
  refusing,
  savedTree,
  startingState,
} from '#modules/test-main/main'
import {newMcpServerId} from '@uz/contract/mcp-servers'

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

export function fakeMain(saved: Saved = {}) {
  const entries = [...(saved.entries ?? [])]
  let status = [...(saved.status ?? [])]
  let finishSignIn: ((outcome: SignInOutcome) => void) | null = null

  function library() {
    return {
      mcpServers: {entries: structuredClone(entries)},
      mcpServerStatus: [...status],
      missingPrograms: [...(saved.missingPrograms ?? [])],
    }
  }

  function changed(): void {
    main.publish({type: 'MCP_SERVERS_CHANGED', ...library()})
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

  const main = fakeBridge({
    greeting: () =>
      startingState({
        providers: saved.providers ?? [
          providerStatus('claude'),
          providerStatus('chatgpt'),
        ],
        ...library(),
      }),
    answers: {
      'mcp-server.add': ({servers}) => ({
        ok: true,
        value: {entries: add(servers)},
      }),
      'mcp-server.update': ({id, name, transport}) => {
        const before = entries[entryAt(id)]?.transport

        if (JSON.stringify(before) !== JSON.stringify(transport)) {
          forgetStatus(id)
        }

        return {ok: true, value: change(id, {name, transport})}
      },
      'mcp-server.set-on-in-new-trees': ({id, on}) => ({
        ok: true,
        value: change(id, {onInNewTrees: on}),
      }),
      'mcp-server.delete': ({id}) => {
        entries.splice(entryAt(id), 1)
        forgetStatus(id)
        changed()

        return {ok: true, value: {}}
      },
      'mcp-server.import': ({from}) => ({
        ok: true,
        value: saved.imports?.[from] ?? {servers: [], dropped: [], file: null},
      }),
      'mcp-server.sign-in': async () =>
        new Promise<SignInOutcome>(resolve => {
          finishSignIn = resolve
        }),
      'mcp-server.cancel-sign-in': () => {
        finishSignIn?.(refusedWith('Sign-in canceled.'))

        return {ok: true, value: {}}
      },
      'tree.set-mcp-server': ({treeId}) => ({
        ok: true,
        value: savedTree({id: treeId}),
      }),
      ...refusing(saved.refuses ?? [], 'The disk is full.'),
    },
  })

  return {
    ...main,
    finishSignIn: (outcome: SignInOutcome) => finishSignIn?.(outcome),
  }
}
