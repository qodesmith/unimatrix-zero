import type {LinkedFolderCommand} from './fake-linked-folder'
import type {McpServerCommand} from './fake-mcp-servers'
import type {FakeSnapshot, TreeFileCommand} from './fake-tree-files'
import type {TreePanelCommand} from './fake-tree-panel'
import type {Attachment} from '@uz/contract/attachments'
import type {Bridge} from '@uz/contract/bridge'
import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'
import type {Layout} from '@uz/contract/layout'
import type {
  McpImportResult,
  McpImportSource,
  McpServerEntry,
} from '@uz/contract/mcp-servers'
import type {Model} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'
import type {SystemPromptEntry} from '@uz/contract/system-prompts'
import type {TreeFile, TreeFileDetails} from '@uz/contract/tree-files'
import type {Tree} from '@uz/contract/trees'
import type {Prompt, Reply, StreamingReply} from '@uz/contract/turns'

import {CAPABILITIES} from '#modules/test-providers/main'
import {
  AttachmentMediaTypeSchema,
  FOLDER_MEDIA_TYPE,
} from '@uz/contract/attachments'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS, defaultEntry} from '@uz/contract/system-prompts'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'

import {fakeLinkedFolder, isLinkedFolderCommand} from './fake-linked-folder'
import {fakeMcpServers, isMcpServerCommand} from './fake-mcp-servers'
import {fakeTreeFiles, isTreeFileCommand} from './fake-tree-files'
import {fakeTreePanel, isTreePanelCommand} from './fake-tree-panel'

export type {FakeSnapshot} from './fake-tree-files'

type AttachmentAdd = Extract<Command, {type: 'attachment.add'}>

export function treeFile(
  path: string,
  fields: Partial<TreeFile> = {}
): TreeFile {
  return {
    id: crypto.randomUUID().replaceAll('-', ''),
    path,
    size: 12,
    change: null,
    ...fields,
  }
}

export const receivedAt = '2026-10-19T12:00:00.000Z'

export const account = {email: 'sam@example.com', plan: 'Max'}

const fakeModel: Model = {
  id: 'fake',
  name: 'Fake',
  isDefault: true,
  resolvesTo: null,
  needsAppUpdate: false,
}

export function savedTree(fields: Partial<Tree> = {}): Tree {
  return {
    id: crypto.randomUUID(),
    title: null,
    firstLine: null,
    createdAt: receivedAt,
    lastActiveAt: receivedAt,
    unseenFailure: false,
    systemPrompt: {id: crypto.randomUUID(), text: ''},
    tools: DEFAULT_TREE_TOOLS,
    mcpServerIds: [],
    setupCommand: null,
    linkedFolder: null,
    permissionMode: null,
    grants: [],
    ...fields,
  }
}

interface Saved {
  trees?: Tree[]
  prompts?: Prompt[]
  replies?: Reply[]
  streaming?: StreamingReply[]
  firstLaunch?: boolean
  settings?: Partial<Settings>
  systemPrompts?: SystemPromptEntry[]
  mcpServers?: McpServerEntry[]
  /** What each import finds; one missing finds nothing. */
  mcpImports?: Partial<Record<McpImportSource, McpImportResult>>
  layout?: Partial<Layout>
  /** By Reply id; a Reply missing here has no files. */
  snapshots?: Record<string, FakeSnapshot>
  fileDetails?: Record<string, Partial<TreeFileDetails>>
  /** What the folder picker gives, one pick each. */
  pickedFolders?: string[]
  /** Folders that aren't empty, which no folder command takes. */
  notEmptyFolders?: string[]
}

function mediaTypeOf(type = '') {
  const known = AttachmentMediaTypeSchema.safeParse(type).data

  if (known && known !== FOLDER_MEDIA_TYPE) return known

  return type.startsWith('text/') ? 'text/plain' : 'application/octet-stream'
}

export type FakeMain = ReturnType<typeof fakeMain>

export function fakeMain(saved: Saved = {}) {
  const trees = [...(saved.trees ?? [])]
  const prompts = [...(saved.prompts ?? [])]
  const replies = [...(saved.replies ?? [])]
  const settings: Settings = {...DEFAULT_SETTINGS, ...saved.settings}
  const layout: Layout = {...DEFAULT_LAYOUT, ...saved.layout}
  const library = [...PRESETS, ...(saved.systemPrompts ?? [])]
  const mcpServers = [...(saved.mcpServers ?? [])]
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()
  const attachments = new Map<string, Attachment>()
  const dropped = new Map<string, File>()
  const pickedFolders = [...(saved.pickedFolders ?? [])]

  function keep({file, shrunk}: AttachmentAdd) {
    const from = file.type === 'dropped' ? dropped.get(file.fileId) : null

    const attachment: Attachment = {
      id: crypto.randomUUID(),
      name: from?.name ?? (file.type === 'pasted' ? file.name : 'file'),
      mediaType: mediaTypeOf(from?.type),
      size: from?.size ?? (file.type === 'pasted' ? file.bytes.byteLength : 0),
      shrunkSize: shrunk?.byteLength ?? null,
      folderPath: null,
      missing: false,
      extraction: null,
    }

    attachments.set(attachment.id, attachment)

    return attachment
  }

  function attachmentsOf(ids: string[] = []) {
    return ids.flatMap(id => attachments.get(id) ?? [])
  }

  function publish(event: AppEvent) {
    for (const listener of listeners) listener(event)
  }

  function change(index: number, tree: Tree) {
    trees[index] = tree
    publish({type: 'TREE_CHANGED', tree})

    return tree
  }

  function changeTree(
    treeId: string,
    edit: (tree: Tree) => Tree
  ): CommandOutcome<CommandType> {
    const index = trees.findIndex(tree => tree.id === treeId)
    const found = trees[index]

    if (!found) return {ok: false, error: {code: 'not-found', message: 'Gone'}}

    return {ok: true, value: change(index, edit(found))}
  }

  function followGlobalMode(treeIds: string[]): CommandOutcome<CommandType> {
    for (const treeId of treeIds) {
      changeTree(treeId, tree => ({...tree, permissionMode: null}))
    }

    return {ok: true, value: {}}
  }

  const snapshots = saved.snapshots ?? {}
  const answerTreeFile = fakeTreeFiles(snapshots, saved.fileDetails)

  const answerTreePanel = fakeTreePanel(changeTree)

  const answerMcpServers = fakeMcpServers({
    entries: mcpServers,
    imports: saved.mcpImports ?? {},
    trees,
    publish,
    changeTree,
  })

  const answerLinkedFolder = fakeLinkedFolder({
    pickedFolders,
    notEmptyFolders: saved.notEmptyFolders ?? [],
    changeTree,
  })

  function systemPrompts() {
    return {entries: library.map(entry => ({...entry}))}
  }

  function changeLibrary(
    command: Extract<Command, {type: `system-prompt.${string}`}>
  ): CommandOutcome<CommandType> {
    const index = library.findIndex(
      entry => 'id' in command && entry.id === command.id && !entry.preset
    )

    if (command.type === 'system-prompt.create') {
      const {name, text} = command
      const entry = {id: crypto.randomUUID(), name, text, preset: false}

      library.push(entry)
      publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})

      return {ok: true, value: entry}
    }

    if (index === -1) {
      return {ok: false, error: {code: 'not-found', message: 'Gone'}}
    }

    if (command.type === 'system-prompt.update') {
      const {id, name, text} = command
      const entry = {id, name, text, preset: false}

      library[index] = entry
      publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})

      return {ok: true, value: entry}
    }

    library.splice(index, 1)
    publish({type: 'SYSTEM_PROMPTS_CHANGED', systemPrompts: systemPrompts()})

    if (settings.defaultSystemPromptId === command.id) {
      settings.defaultSystemPromptId = DEFAULT_SETTINGS.defaultSystemPromptId
      publish({type: 'SETTINGS_CHANGED', settings: {...settings}})
    }

    return {ok: true, value: {}}
  }

  function answer(
    command: Exclude<
      Command,
      | {
          type:
            | 'attachment.add'
            | 'snapshots.download-again'
            | 'image.load'
            | 'reply.answer-admin-ask'
            | 'trees.use-global-permission-mode'
        }
      | TreePanelCommand
      | McpServerCommand
      | {type: `system-prompt.${string}`}
      | TreeFileCommand
      | LinkedFolderCommand
    >
  ): CommandOutcome<CommandType> {
    if ('provider' in command) return {ok: true, value: {}}

    if (command.type === 'app.ping') {
      return {ok: true, value: {nonce: command.nonce, receivedAt}}
    }

    if (command.type === 'tree.list') {
      return {ok: true, value: {trees: trees.toReversed()}}
    }

    if (command.type === 'settings.update') {
      Object.assign(settings, command.changes)
      publish({type: 'SETTINGS_CHANGED', settings: {...settings}})

      return {ok: true, value: {...settings}}
    }

    if (command.type === 'layout.update') {
      Object.assign(layout, command.changes)
      publish({type: 'LAYOUT_CHANGED', layout: {...layout}})

      return {ok: true, value: {...layout}}
    }

    if (command.type === 'tree.create') {
      const tree = savedTree({
        systemPrompt: {
          id: crypto.randomUUID(),
          text: defaultEntry(library, settings.defaultSystemPromptId).text,
        },
        tools: {...settings.toolDefaults},
        mcpServerIds: mcpServers.flatMap(entry =>
          entry.onInNewTrees ? [entry.id] : []
        ),
      })

      trees.push(tree)
      publish({type: 'TREE_CREATED', tree})

      return {ok: true, value: tree}
    }

    const index = trees.findIndex(tree => tree.id === command.treeId)
    const found = trees[index]

    if (!found) return {ok: false, error: {code: 'not-found', message: 'Gone'}}

    if (command.type === 'tree.open') {
      return {
        ok: true,
        value: found.unseenFailure
          ? change(index, {...found, unseenFailure: false})
          : found,
      }
    }

    if (command.type === 'tree.delete') {
      trees.splice(index, 1)
      publish({type: 'TREE_DELETED', treeId: found.id})

      return {ok: true, value: {}}
    }

    if (command.type === 'tree.turns') {
      const {treeId} = command

      return {
        ok: true,
        value: {
          prompts: prompts.filter(prompt => prompt.treeId === treeId),
          replies: replies.filter(reply => reply.treeId === treeId),
        },
      }
    }

    if (command.type === 'prompt.send') {
      const prompt = {
        id: crypto.randomUUID(),
        treeId: command.treeId,
        parentReplyId: command.parentReplyId,
        text: command.text,
        attachments: attachmentsOf(command.attachmentIds),
        userEdit: [],
        createdAt: receivedAt,
      }

      const reply: Reply = {
        id: crypto.randomUUID(),
        treeId: command.treeId,
        promptId: prompt.id,
        provider: command.model.provider,
        model: command.model.model,
        systemPromptId: found.systemPrompt.id,
        status: 'streaming',
        content: [],
        contextSize: null,
        contextWindow: null,
        failure: null,
        compacted: false,
        rebuilt: false,
        files: [],
        createdAt: receivedAt,
      }

      prompts.push(prompt)
      replies.push(reply)

      return {
        ok: true,
        value: {prompt, reply, removed: {promptIds: [], replyIds: []}},
      }
    }

    if (command.type === 'tree.set-system-prompt') {
      const systemPrompt = {id: crypto.randomUUID(), text: command.text}

      return {ok: true, value: change(index, {...found, systemPrompt})}
    }

    if (command.type === 'tree.rename') {
      return {ok: true, value: change(index, {...found, title: command.title})}
    }

    return {ok: false, error: {code: 'not-found', message: 'Gone'}}
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a test fake: each answer matches its command by hand
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === 'attachment.add') {
        return {ok: true, value: {attachment: keep(command)}}
      }

      if (command.type === 'snapshots.download-again') {
        return {ok: true, value: {}}
      }

      if (isTreePanelCommand(command)) return answerTreePanel(command)

      if (isMcpServerCommand(command)) return answerMcpServers(command)

      if (command.type === 'trees.use-global-permission-mode') {
        return followGlobalMode(command.treeIds)
      }

      if (command.type === 'reply.answer-admin-ask') {
        const {decision, ...ask} = command
        const outcome = decision.answer === 'allow' ? 'allowed' : 'denied'

        publish({...ask, type: 'ADMIN_ASK_RESOLVED', answer: outcome})

        return {ok: true, value: {}}
      }

      if (isTreeFileCommand(command)) return answerTreeFile(command)

      if (isLinkedFolderCommand(command)) return answerLinkedFolder(command)

      if (command.type === 'image.load') {
        return {ok: true, value: {dataUrl: 'data:image/png;base64,'}}
      }

      if (
        command.type === 'system-prompt.create' ||
        command.type === 'system-prompt.update' ||
        command.type === 'system-prompt.delete'
      ) {
        return changeLibrary(command)
      }

      return answer(command)
    }) as Bridge['send'],
    subscribe: listener => {
      listeners.add(listener)
      listener({
        type: 'SNAPSHOT',
        app: {version: '0.0.0'},
        replies: saved.streaming ?? [],
        approvals: [],
        adminAsks: [],
        providers: [
          {
            provider: 'claude',
            status: saved.firstLaunch ? 'not-connected' : 'ready',
            account: saved.firstLaunch ? null : account,
            capabilities: saved.firstLaunch ? null : CAPABILITIES.claude,
          },
          {
            provider: 'chatgpt',
            status: 'not-connected',
            account: null,
            capabilities: null,
          },
        ],
        models: {claude: [fakeModel], chatgpt: []},
        lastModel: null,
        signIn: null,
        settings: {...settings},
        systemPrompts: systemPrompts(),
        mcpServers: {entries: structuredClone(mcpServers)},
        mcpServerStatus: [],
        missingPrograms: [],
        layout: {...layout},
      })

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async file => {
      const id = crypto.randomUUID()

      dropped.set(id, file)

      return {ok: true, id}
    },
  }

  return {...bridge, sent, trees, replies, layout, snapshots, publish}
}
