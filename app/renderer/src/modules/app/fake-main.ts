import type {FakeRestore} from './fake-archives'
import type {FakeStorage} from './fake-storage'
import type {FakeSummaries, FakeSummaryPlan} from './fake-summaries'
import type {FakeSnapshot} from './fake-tree-files'
import type {FakeSearch} from './fake-trees'
import type {CommandOutcome} from '@uz/contract/commands'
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
  fakeBridge,
  savedTree,
  startingState,
  TREE_SAVED_AT as receivedAt,
} from '#modules/test-main/main'
import {DEFAULT_LAYOUT} from '@uz/contract/layout'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import {defaultEntry, PRESETS} from '@uz/contract/system-prompts'
import {BUILT_IN_THEMES} from '@uz/contract/theme'

import {fakeArchives} from './fake-archives'
import {fakeAttachments} from './fake-attachments'
import {fakeDiagnostics} from './fake-diagnostics'
import {fakeExports} from './fake-exports'
import {fakeLinkedFolder} from './fake-linked-folder'
import {fakeMcpServers} from './fake-mcp-servers'
import {fakeProviders} from './fake-providers'
import {fakeReports} from './fake-reports'
import {fakeSkills, skillsForNewTree} from './fake-skills'
import {fakeStorage} from './fake-storage'
import {fakeSummaries} from './fake-summaries'
import {fakeSystemPrompts} from './fake-system-prompts'
import {fakeThemes} from './fake-themes'
import {fakeTreeFiles} from './fake-tree-files'
import {fakeTreePanel} from './fake-tree-panel'
import {fakeTrees} from './fake-trees'
import {fakeUsage} from './fake-usage'

export type {FakeSnapshot} from './fake-tree-files'

export {treeFile} from './fake-tree-files'

export {savedTree, TREE_SAVED_AT as receivedAt} from '#modules/test-main/main'

export const account = {email: 'sam@example.com', plan: 'Max'}

const gone = {ok: false, error: {code: 'not-found', message: 'Gone'}} as const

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
  const pickedFolders = [...(saved.pickedFolders ?? [])]
  const themes = [...BUILT_IN_THEMES, ...(saved.themes ?? [])]
  const {dropped, keep, attachmentsOf} = fakeAttachments()

  function publish(event: AppEvent): void {
    main.publish(event)
  }

  function change(index: number, tree: Tree) {
    trees[index] = tree
    publish({type: 'TREE_CHANGED', tree})

    return tree
  }

  function changeTree(
    treeId: string,
    edit: (tree: Tree) => Tree
  ): CommandOutcome<'tree.open'> {
    const index = trees.findIndex(tree => tree.id === treeId)
    const found = trees[index]

    if (!found) return gone

    return {ok: true, value: change(index, edit(found))}
  }

  const snapshots = saved.snapshots ?? {}
  const summaries = fakeSummaries(saved.summaryPlan)
  const usage = fakeUsage(saved, publish)
  const systemPrompts = fakeSystemPrompts({library, settings, publish})

  const skills = fakeSkills({
    folders: skillFolders,
    plugins,
    trees,
    replies,
    snapshots,
    publish,
    changeTree,
  })

  const main = fakeBridge({
    greeting: () =>
      startingState({
        replies: saved.streaming ?? [],
        providers: fakeProviders(account, saved),
        models: saved.models ?? {claude: [fakeModel], chatgpt: []},
        usage: structuredClone(usage.usage),
        settings: {...settings},
        systemPrompts: systemPrompts.systemPrompts(),
        mcpServers: {entries: structuredClone(mcpServers)},
        skills: structuredClone({folders: skillFolders, plugins}),
        layout: {...layout},
        themes: structuredClone(themes),
      }),
    answers: {
      ...fakeTreePanel(changeTree),
      ...fakeTrees({...saved, collections, trees, publish}),
      ...fakeMcpServers({
        entries: mcpServers,
        imports: saved.mcpImports ?? {},
        trees,
        publish,
        changeTree,
        switchPluginServer: skills.switchServer,
      }),
      ...skills.answers,
      ...fakeTreeFiles(snapshots, saved.fileDetails),
      ...fakeLinkedFolder({
        pickedFolders,
        notEmptyFolders: saved.notEmptyFolders ?? [],
        changeTree,
      }),
      ...fakeExports(trees),
      ...fakeArchives(trees, saved.restore),
      ...summaries.answers,
      ...systemPrompts.answers,
      ...fakeThemes({themes, settings, publish}),
      ...fakeStorage(trees, saved.storage),
      ...fakeDiagnostics(publish),
      ...fakeReports(),
      'provider.connect': () => ({ok: true, value: {}}),
      'sign-in.open-page': () => ({ok: true, value: {}}),
      'sign-in.code': () => ({ok: true, value: {}}),
      'sign-in.cancel': () => ({ok: true, value: {}}),
      'usage.refresh': usage.refresh,
      'attachment.add': command => ({
        ok: true,
        value: {attachment: keep(command)},
      }),
      'image.load': () => ({
        ok: true,
        value: {dataUrl: 'data:image/png;base64,'},
      }),
      'reply.stop': () => ({ok: true, value: {}}),
      'snapshots.download-again': () => ({ok: true, value: {}}),
      'reply.answer-admin-ask': ({decision, ...ask}) => {
        publish({
          ...ask,
          type: 'ADMIN_ASK_RESOLVED',
          answer: decision.answer === 'allow' ? 'allowed' : 'denied',
        })

        return {ok: true, value: {}}
      },
      'tree.list': () => ({
        ok: true,
        value: {trees: trees.toReversed(), collections: [...collections]},
      }),
      'settings.update': ({changes}) => {
        Object.assign(settings, changes)
        publish({type: 'SETTINGS_CHANGED', settings: {...settings}})

        return {ok: true, value: {...settings}}
      },
      'layout.update': ({changes}) => {
        Object.assign(layout, changes)
        publish({type: 'LAYOUT_CHANGED', layout: {...layout}})

        return {ok: true, value: {...layout}}
      },
      'tree.create': () => {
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
      },
      'tree.open': ({treeId}) => {
        const found = trees.find(tree => tree.id === treeId)

        if (!found) return gone

        return found.unseenFailure
          ? changeTree(treeId, tree => ({...tree, unseenFailure: false}))
          : {ok: true, value: found}
      },
      'tree.turns': ({treeId}) =>
        trees.some(tree => tree.id === treeId)
          ? {
              ok: true,
              value: {
                prompts: prompts.filter(prompt => prompt.treeId === treeId),
                replies: replies.filter(reply => reply.treeId === treeId),
              },
            }
          : gone,
      'tree.rename': ({treeId, title}) =>
        changeTree(treeId, tree => ({...tree, title})),
      'tree.set-system-prompt': ({treeId, text}) =>
        changeTree(treeId, tree => ({
          ...tree,
          systemPrompt: {id: crypto.randomUUID(), text},
        })),
      'prompt.send': command => {
        const found = trees.find(tree => tree.id === command.treeId)

        if (!found) return gone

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
      },
    },
    registerDroppedFile: async file => {
      const id = crypto.randomUUID()

      dropped.set(id, file)

      return {ok: true, id}
    },
  })

  return {
    ...main,
    trees,
    collections,
    replies,
    layout,
    snapshots,
    summaries: summaries.summaries satisfies FakeSummaries,
  }
}
