import type {ArchiveCommand, FakeRestore} from './fake-archives'
import type {ExportCommand} from './fake-exports'
import type {LinkedFolderCommand} from './fake-linked-folder'
import type {McpServerCommand} from './fake-mcp-servers'
import type {SkillCommand} from './fake-skills'
import type {FakeStorage, StorageCommand} from './fake-storage'
import type {
  FakeSummaries,
  FakeSummaryPlan,
  SummaryCommand,
} from './fake-summaries'
import type {ThemeCommand} from './fake-themes'
import type {FakeSnapshot, TreeFileCommand} from './fake-tree-files'
import type {TreePanelCommand} from './fake-tree-panel'
import type {FakeSearch, TreesCommand} from './fake-trees'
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
import type {Model, ProviderId, Usage} from '@uz/contract/providers'
import type {Settings} from '@uz/contract/settings'
import type {PluginEntry, SkillFolderEntry} from '@uz/contract/skills'
import type {SystemPromptEntry} from '@uz/contract/system-prompts'
import type {ThemeList} from '@uz/contract/theme'
import type {TreeFileDetails} from '@uz/contract/tree-files'
import type {Collection, Tree} from '@uz/contract/trees'
import type {Prompt, Reply, StreamingReply} from '@uz/contract/turns'

import {
  AttachmentMediaTypeSchema,
  FOLDER_MEDIA_TYPE,
} from '@uz/contract/attachments'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {PRESETS, defaultEntry} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'

import {fakeArchives, isArchiveCommand} from './fake-archives'
import {fakeExports, isExportCommand} from './fake-exports'
import {fakeLinkedFolder, isLinkedFolderCommand} from './fake-linked-folder'
import {fakeMcpServers, isMcpServerCommand} from './fake-mcp-servers'
import {fakeProviders} from './fake-providers'
import {receivedAt, savedTree} from './fake-saved-tree'
import {fakeSkills, isSkillCommand, skillsForNewTree} from './fake-skills'
import {fakeStorage, isStorageCommand} from './fake-storage'
import {fakeSummaries, isSummaryCommand} from './fake-summaries'
import {fakeSystemPrompts, isLibraryCommand} from './fake-system-prompts'
import {fakeThemes, isThemeCommand} from './fake-themes'
import {fakeTreeFiles, isTreeFileCommand} from './fake-tree-files'
import {fakeTreePanel, isTreePanelCommand} from './fake-tree-panel'
import {fakeTrees, isTreesCommand} from './fake-trees'
import {fakeUsage} from './fake-usage'

export type {FakeSnapshot} from './fake-tree-files'

export {treeFile} from './fake-tree-files'

export {receivedAt, savedTree} from './fake-saved-tree'

type AttachmentAdd = Extract<Command, {type: 'attachment.add'}>

export const account = {email: 'sam@example.com', plan: 'Max'}

const fakeModel: Model = {
  id: 'fake',
  name: 'Fake',
  isDefault: true,
  resolvesTo: null,
  needsAppUpdate: false,
}

interface Saved extends FakeSearch {
  trees?: Tree[]
  collections?: Collection[]
  prompts?: Prompt[]
  replies?: Reply[]
  streaming?: StreamingReply[]
  firstLaunch?: boolean
  noSandbox?: boolean
  settings?: Partial<Settings>
  systemPrompts?: SystemPromptEntry[]
  mcpServers?: McpServerEntry[]
  mcpImports?: Partial<Record<McpImportSource, McpImportResult>>
  skillFolders?: SkillFolderEntry[]
  plugins?: PluginEntry[]
  layout?: Partial<Layout>
  /** By Reply id. */
  snapshots?: Record<string, FakeSnapshot>
  fileDetails?: Record<string, Partial<TreeFileDetails>>
  pickedFolders?: string[]
  notEmptyFolders?: string[]
  summaryPlan?: FakeSummaryPlan
  models?: Record<ProviderId, Model[]>
  themes?: ThemeList
  storage?: FakeStorage
  restore?: FakeRestore
  usage?: Record<ProviderId, Usage | null>
}

function mediaTypeOf(type = '') {
  const known = AttachmentMediaTypeSchema.safeParse(type).data

  if (known && known !== FOLDER_MEDIA_TYPE) return known

  return type.startsWith('text/') ? 'text/plain' : 'application/octet-stream'
}

export type FakeMain = ReturnType<typeof fakeMain>

export function fakeMain(saved: Saved = {}) {
  const trees = [...(saved.trees ?? [])]
  const collections = [...(saved.collections ?? [])]
  const prompts = [...(saved.prompts ?? [])]
  const replies = [...(saved.replies ?? [])]
  const settings: Settings = {...DEFAULT_SETTINGS, ...saved.settings}
  const layout: Layout = {...DEFAULT_LAYOUT, ...saved.layout}
  const library = [...PRESETS, ...(saved.systemPrompts ?? [])]
  const mcpServers = [...(saved.mcpServers ?? [])]
  const skillFolders = [...(saved.skillFolders ?? [])]
  const plugins = [...(saved.plugins ?? [])]
  const sent: Command[] = []
  const listeners = new Set<(event: AppEvent) => void>()
  const attachments = new Map<string, Attachment>()
  const dropped = new Map<string, File>()
  const pickedFolders = [...(saved.pickedFolders ?? [])]
  const themes = [...BUILT_IN_THEMES, ...(saved.themes ?? [])]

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

  const snapshots = saved.snapshots ?? {}
  const answerTreeFile = fakeTreeFiles(snapshots, saved.fileDetails)

  const answerTreePanel = fakeTreePanel(changeTree)

  const answerExport = fakeExports(trees)

  const answerArchive = fakeArchives(trees, saved.restore)

  const answerStorage = fakeStorage(trees, saved.storage)

  const {summaries, answerSummary} = fakeSummaries(saved.summaryPlan)

  const answerTrees = fakeTrees({...saved, collections, trees, publish})

  const answerSkills = fakeSkills({
    folders: skillFolders,
    plugins,
    trees,
    replies,
    snapshots,
    publish,
    changeTree,
  })

  const answerMcpServers = fakeMcpServers({
    entries: mcpServers,
    imports: saved.mcpImports ?? {},
    trees,
    publish,
    changeTree,
    switchPluginServer: answerSkills.switchServer,
  })

  const answerLinkedFolder = fakeLinkedFolder({
    pickedFolders,
    notEmptyFolders: saved.notEmptyFolders ?? [],
    changeTree,
  })

  const answerTheme = fakeThemes({themes, settings, publish})

  const usage = fakeUsage(saved, publish)

  const {systemPrompts, changeLibrary} = fakeSystemPrompts({
    library,
    settings,
    publish,
  })

  function answer(
    command: Exclude<
      Command,
      | {
          type:
            | 'attachment.add'
            | 'snapshots.download-again'
            | 'image.load'
            | 'reply.answer-admin-ask'
        }
      | TreePanelCommand
      | TreesCommand
      | McpServerCommand
      | SkillCommand
      | {type: `system-prompt.${string}`}
      | TreeFileCommand
      | LinkedFolderCommand
      | ExportCommand
      | ArchiveCommand
      | SummaryCommand
      | ThemeCommand
      | StorageCommand
    >
  ): CommandOutcome<CommandType> {
    if ('provider' in command) return {ok: true, value: {}}

    if (command.type === 'app.ping') {
      return {ok: true, value: {nonce: command.nonce, receivedAt}}
    }

    if (command.type === 'tree.list') {
      return {
        ok: true,
        value: {trees: trees.toReversed(), collections: [...collections]},
      }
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
        ...skillsForNewTree(
          skillFolders,
          plugins,
          mcpServers.flatMap(entry => (entry.onInNewTrees ? [entry.id] : []))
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
        subagents: [],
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

  function answerAdminAsk({
    decision,
    ...ask
  }: Extract<Command, {type: 'reply.answer-admin-ask'}>) {
    const outcome = decision.answer === 'allow' ? 'allowed' : 'denied'

    publish({...ask, type: 'ADMIN_ASK_RESOLVED', answer: outcome})

    return {ok: true, value: {}} as const
  }

  const bridge: Bridge = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, complexity -- a test fake: one case per kind of command, each answer matched to its command by hand
    send: (async (command: Command) => {
      sent.push(command)

      if (command.type === 'attachment.add') {
        return {ok: true, value: {attachment: keep(command)}}
      }

      if (command.type === 'usage.refresh') return usage.refresh(command)

      if (command.type === 'snapshots.download-again') {
        return {ok: true, value: {}}
      }

      if (isTreePanelCommand(command)) return answerTreePanel(command)

      if (isTreesCommand(command)) return answerTrees(command)

      if (isMcpServerCommand(command)) return answerMcpServers(command)

      if (isSkillCommand(command)) return answerSkills.answer(command)

      if (command.type === 'reply.answer-admin-ask')
        return answerAdminAsk(command)

      if (isTreeFileCommand(command)) return answerTreeFile(command)

      if (isLinkedFolderCommand(command)) return answerLinkedFolder(command)

      if (isExportCommand(command)) return answerExport(command)

      if (isArchiveCommand(command)) return answerArchive(command)

      if (isSummaryCommand(command)) return answerSummary(command)

      if (command.type === 'image.load') {
        return {ok: true, value: {dataUrl: 'data:image/png;base64,'}}
      }

      if (isLibraryCommand(command)) return changeLibrary(command)

      if (isThemeCommand(command)) return answerTheme(command)

      if (isStorageCommand(command)) return answerStorage(command)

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
        providers: fakeProviders(account, saved),
        models: saved.models ?? {claude: [fakeModel], chatgpt: []},
        usage: structuredClone(usage.usage),
        lastModel: null,
        signIn: null,
        settings: {...settings},
        systemPrompts: systemPrompts(),
        mcpServers: {entries: structuredClone(mcpServers)},
        mcpServerStatus: [],
        missingPrograms: [],
        skills: structuredClone({folders: skillFolders, plugins}),
        disk: {level: 'ok'},
        layout: {...layout},
        themes: structuredClone(themes),
      })

      return () => listeners.delete(listener)
    },
    registerDroppedFile: async file => {
      const id = crypto.randomUUID()

      dropped.set(id, file)

      return {ok: true, id}
    },
  }

  return {
    ...bridge,
    sent,
    trees,
    collections,
    replies,
    layout,
    snapshots,
    summaries: summaries satisfies FakeSummaries,
    publish,
  }
}
