import type {AdminAsks} from '#modules/admin-asks/main'
import type {Archives, Restore} from '#modules/archives/main'
import type {Attachments} from '#modules/attachments/main'
import type {Connections} from '#modules/connections/main'
import type {Exports} from '#modules/exports/main'
import type {LayoutStore} from '#modules/layout/main'
import type {Mcp, McpServers} from '#modules/mcp-servers/main'
import type {RemoteImages} from '#modules/remote-images/main'
import type {Search} from '#modules/search/main'
import type {SettingsStore} from '#modules/settings/main'
import type {Skills} from '#modules/skills/main'
import type {Storage} from '#modules/storage/main'
import type {Summaries} from '#modules/summaries/main'
import type {SystemPrompts} from '#modules/system-prompts/main'
import type {Themes} from '#modules/themes/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {Trees} from '#modules/trees/main'
import type {Turns} from '#modules/turns/main'
import type {Command, CommandResult, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

import {archiveHandlers} from './archives'
import {collectionHandlers} from './collections'
import {refuseUnfit} from './copy-space'
import {mcpServerHandlers} from './mcp-servers'
import {NotFoundError, found} from './not-found'
import {skillHandlers} from './skills'
import {storageHandlers} from './storage'
import {systemPromptHandlers} from './system-prompts'
import {themeHandlers} from './themes'

export {NotFoundError} from './not-found'

export interface HandlerDeps {
  now: () => Date
  trees: Trees
  turns: Turns
  adminAsks: AdminAsks
  treeFiles: Pick<
    TreeFiles,
    | 'withChangedFiles'
    | 'listFiles'
    | 'saveFilesCopy'
    | 'describeFile'
    | 'openFile'
    | 'revealFile'
    | 'saveFileCopy'
    | 'thumbnail'
    | 'workInFolder'
    | 'moveFilesToFolder'
    | 'putThreadInFolder'
    | 'setFolderSync'
    | 'stopWorkingInFolder'
    | 'showFiles'
    | 'treeDeleted'
    | 'threadFolder'
    | 'lackingSpaceFor'
  >
  connections: Pick<
    Connections,
    | 'connect'
    | 'openPage'
    | 'submitCode'
    | 'cancel'
    | 'runningReplies'
    | 'signOut'
    | 'remove'
    | 'downloadAgain'
  >
  attachments: Pick<Attachments, 'add' | 'withMissingCopies' | 'makeTreeLinks'>
  exports: Exports
  archives: Pick<Archives, 'contents' | 'save'>
  restore: Pick<Restore, 'pick' | 'open' | 'restore'>
  summaries: Summaries
  storage: Pick<Storage, 'figure' | 'overview' | 'reveal' | 'deleting'>
  images: RemoteImages
  settings: SettingsStore
  systemPrompts: SystemPrompts
  themes: Themes
  mcpServers: McpServers
  mcp: Pick<
    Mcp,
    | 'import'
    | 'signIn'
    | 'cancelSignIn'
    | 'forgetStatus'
    | 'libraryChanged'
    | 'check'
  >
  skills: Skills
  layout: LayoutStore
  search: Search
  downloadGitAgain: () => void
  publish: (event: AppEvent) => void
}

type Handler<T extends CommandType> = (
  command: Extract<Command, {type: T}>,
  deps: HandlerDeps
) => Promise<CommandResult<T>> | CommandResult<T>

export type Handlers = {[T in CommandType]: Handler<T>}

const REPLY_GONE = 'That Reply no longer exists.'

function replyFound<T>(value: T | null): T {
  if (value === null) throw new NotFoundError(REPLY_GONE)

  return value
}

function fileFound<T>(file: T | null | false): T {
  if (file === null || file === false) {
    throw new NotFoundError('That file is no longer in the Tree’s files.')
  }

  return file
}

export const handlers: Handlers = {
  'app.ping': ({nonce}, {now}) => ({nonce, receivedAt: now().toISOString()}),

  'tree.create': (
    _command,
    {now, trees, attachments, systemPrompts, settings, skills, publish}
  ) => {
    const tree = trees.create(
      now(),
      systemPrompts.defaultText(),
      settings.read().toolDefaults,
      skills.newTreeSkills()
    )

    attachments.makeTreeLinks([tree.id])

    publish({type: 'TREE_CREATED', tree})

    return tree
  },

  'tree.list': (_command, {trees}) => ({
    trees: trees.list(),
    collections: trees.collections.list(),
  }),

  'search.trees': ({query, filters, sort}, {search, now}) => ({
    hits: search.trees({query, filters, sort}, now()),
  }),

  'tree.open': ({treeId}, {trees, publish}) => {
    const seen = trees.markSeen(treeId)

    if (seen?.changed) publish({type: 'TREE_CHANGED', tree: seen.tree})

    return found(seen?.tree ?? null)
  },

  'tree.rename': ({treeId, title}, {trees, publish}) => {
    const tree = found(trees.rename(treeId, title))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'trees.delete': ({treeIds}, {trees, turns, treeFiles, storage, publish}) => {
    const present = [...new Set(treeIds)].filter(id => trees.get(id))

    if (present.length === 0) {
      throw new NotFoundError('That Tree no longer exists.')
    }

    storage.deleting({kind: 'trees', treeIds: present}, () => {
      for (const treeId of present) {
        turns.stopAll(treeId)
        treeFiles.treeDeleted(treeId)
        trees.delete(treeId)
        publish({type: 'TREE_DELETED', treeId})
      }
    })

    return {}
  },

  ...collectionHandlers,

  'tree.set-setup-command': ({treeId, command}, {trees, publish}) => {
    const tree = found(trees.setSetupCommand(treeId, command))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'tree.set-permission-mode': ({treeId, mode}, {trees, publish}) => {
    const tree = found(trees.setPermissionMode(treeId, mode))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'trees.use-global-permission-mode': ({treeIds}, {trees, publish}) => {
    for (const tree of trees.useGlobalPermissionMode(treeIds)) {
      publish({type: 'TREE_CHANGED', tree})
    }

    return {}
  },

  'tree.revoke-grant': ({treeId, grant}, {trees, publish}) => {
    const tree = found(trees.revokeGrant(treeId, grant))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'tree.work-in-folder': async (
    {treeId, replyId, folder},
    {trees, treeFiles, publish}
  ) => {
    found(trees.get(treeId))

    const outcome = await treeFiles.workInFolder({treeId, replyId, folder})

    if (outcome === 'linked') {
      publish({type: 'TREE_CHANGED', tree: found(trees.get(treeId))})
    }

    return {outcome}
  },

  'tree.move-files-to-folder': async (
    {treeId, replyId, folder},
    {trees, treeFiles, publish}
  ) => {
    found(trees.get(treeId))

    const outcome = await treeFiles.moveFilesToFolder({
      treeId,
      replyId,
      folder,
    })

    if (outcome === 'linked') {
      publish({type: 'TREE_CHANGED', tree: found(trees.get(treeId))})
    }

    return {outcome}
  },

  'tree.put-thread-in-folder': async (
    {treeId, replyId, replaceFolderFiles},
    {trees, treeFiles, publish}
  ) => {
    found(trees.get(treeId))
    await treeFiles.putThreadInFolder(treeId, replyId, {replaceFolderFiles})
    publish({type: 'TREE_CHANGED', tree: found(trees.get(treeId))})

    return {}
  },

  'tree.set-folder-sync': ({treeId, sync}, {trees, treeFiles, publish}) => {
    found(trees.get(treeId))
    treeFiles.setFolderSync(treeId, sync)

    const tree = found(trees.get(treeId))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'tree.stop-working-in-folder': async (
    {treeId},
    {trees, treeFiles, publish}
  ) => {
    found(trees.get(treeId))
    await treeFiles.stopWorkingInFolder(treeId)
    publish({type: 'TREE_CHANGED', tree: found(trees.get(treeId))})

    return {}
  },

  'tree.set-system-prompt': ({treeId, text}, {trees, publish}) => {
    const tree = found(trees.setSystemPrompt(treeId, text))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'tree.set-tools': ({treeId, changes}, {trees, publish}) => {
    const tree = found(trees.setTools(treeId, changes))
    publish({type: 'TREE_CHANGED', tree})

    return tree
  },

  'tree.turns': async ({treeId}, {trees, turns, treeFiles, attachments}) => {
    found(trees.get(treeId))

    const {prompts, replies} = turns.list(treeId)

    return {
      prompts: await attachments.withMissingCopies(prompts),
      replies: await treeFiles.withChangedFiles(treeId, replies),
    }
  },

  'prompt.send': async (command, {trees, turns, attachments, treeFiles}) => {
    found(trees.get(command.treeId))

    await refuseUnfit(treeFiles, turns.plannedSend(command), 'send')

    const sent = turns.sendPrompt(command)

    if (!sent) throw new NotFoundError(REPLY_GONE)

    const [prompt = sent.prompt] = await attachments.withMissingCopies([
      sent.prompt,
    ])

    return {...sent, prompt}
  },

  'prompt.delete': ({treeId, promptId}, {trees, turns, storage}) => {
    found(trees.get(treeId))

    const deleted = storage.deleting({kind: 'prompt', treeId, promptId}, () =>
      turns.deletePrompt(treeId, promptId)
    )

    if (!deleted) throw new NotFoundError('That Prompt no longer exists.')

    return deleted
  },

  'reply.stop': ({treeId, replyId}, {turns}) => {
    turns.stop(treeId, replyId)

    return {}
  },

  'reply.answer-approval': (command, {trees, turns, adminAsks, publish}) => {
    const {treeId, replyId, answer, adminPassword} = command
    const waiting = turns.waitingApproval(command)
    const action = waiting?.action

    // Before the answer goes out: the command may reach `uz-admin` at once,
    // which asks main for the password.
    if (
      adminPassword !== undefined &&
      answer !== 'deny' &&
      action?.kind === 'command' &&
      action.asksAdminPassword
    ) {
      adminAsks.hold(replyId, {
        command: action.command,
        password: adminPassword,
        toolCallId: waiting?.toolCallId,
      })
    }

    let answered: boolean

    try {
      answered = turns.answerApproval(command)
    } finally {
      // The grant is kept even when the host can't be reached.
      if (waiting && answer === 'always-allow') {
        publish({type: 'TREE_CHANGED', tree: found(trees.get(treeId))})
      }
    }

    if (!answered) {
      adminAsks.commandEnded(replyId, waiting?.toolCallId)

      throw new NotFoundError('That Approval card is no longer waiting.')
    }

    return {}
  },

  'reply.answer-admin-ask': (command, {adminAsks}) => {
    if (!adminAsks.answer(command)) {
      throw new NotFoundError('That Admin card is no longer waiting.')
    }

    return {}
  },

  'reply.retry': async ({treeId, replyId}, {trees, turns, treeFiles}) => {
    found(trees.get(treeId))

    await refuseUnfit(treeFiles, turns.plannedRetry({treeId, replyId}), 'retry')

    const reply = turns.retry(treeId, replyId)

    if (!reply) throw new NotFoundError(REPLY_GONE)

    return {reply}
  },

  'provider.connect': ({provider}, {connections}) => {
    connections.connect(provider)

    return {}
  },

  'sign-in.open-page': ({provider}, {connections}) => {
    connections.openPage(provider)

    return {}
  },

  'sign-in.code': ({provider, code}, {connections}) => {
    connections.submitCode(provider, code)

    return {}
  },

  'sign-in.cancel': ({provider}, {connections}) => {
    connections.cancel(provider)

    return {}
  },

  'provider.running-replies': ({provider}, {connections}) => ({
    count: connections.runningReplies(provider),
  }),

  'provider.sign-out': async ({provider}, {connections}) => {
    await connections.signOut(provider)

    return {}
  },

  'provider.remove': async ({provider}, {connections}) => {
    await connections.remove(provider)

    return {}
  },

  'provider.download-again': ({provider}, {connections}) => {
    void connections.downloadAgain(provider).catch(() => undefined)

    return {}
  },

  'image.load': async ({url}, {images}) => images.load(url),

  'attachment.add': async ({file, shrunk}, {attachments}) => ({
    attachment: await attachments.add(file, shrunk),
  }),

  'settings.update': ({changes}, {settings, publish}) => {
    const saved = settings.update(changes)
    publish({type: 'SETTINGS_CHANGED', settings: saved})

    return saved
  },

  ...systemPromptHandlers,

  ...mcpServerHandlers,

  ...skillHandlers,

  ...themeHandlers,

  'layout.update': ({changes}, {layout, publish}) => {
    const saved = layout.update(changes)
    publish({type: 'LAYOUT_CHANGED', layout: saved})

    return saved
  },

  'snapshots.download-again': (_command, {downloadGitAgain}) => {
    downloadGitAgain()

    return {}
  },

  'tree-files.list': async ({treeId, replyId}, {trees, treeFiles}) => {
    found(trees.get(treeId))

    return replyFound(await treeFiles.listFiles(treeId, replyId))
  },

  'tree-files.save-copy': async ({treeId, replyId}, {trees, treeFiles}) => {
    found(trees.get(treeId))

    return replyFound(await treeFiles.saveFilesCopy(treeId, replyId))
  },

  'export.preview': async ({treeId, format, includeSystemPrompt}, {exports}) =>
    found(await exports.preview(treeId, format, {includeSystemPrompt})),

  'export.save': async ({treeId, format, includeSystemPrompt}, {exports}) =>
    found(await exports.save(treeId, format, {includeSystemPrompt})),

  ...storageHandlers,
  ...archiveHandlers,

  'summary.plan': async ({treeId, target, model}, {summaries}) =>
    found(await summaries.plan({treeId, target, model})),

  'summary.start': async ({summaryId, treeId, target, model}, {summaries}) =>
    found(await summaries.start({summaryId, treeId, target, model})),

  'summary.stop': ({summaryId}, {summaries}) => {
    summaries.stop(summaryId)

    return {}
  },

  'summary.save': async ({summaryId}, {summaries}) => {
    const saved = await summaries.save(summaryId)

    if (!saved) throw new NotFoundError('That Summary was closed.')

    return saved
  },

  'summary.close': ({summaryId}, {summaries}) => {
    summaries.close(summaryId)

    return {}
  },

  'tree-files.show': ({shown}, {treeFiles}) => {
    treeFiles.showFiles(shown)

    return {}
  },

  'tree-file.describe': async ({fileId}, {treeFiles}) =>
    fileFound(await treeFiles.describeFile(fileId)),

  'tree-file.open': async ({fileId, with: how}, {treeFiles}) => {
    fileFound(await treeFiles.openFile(fileId, how))

    return {}
  },

  'tree-file.reveal': async ({fileId}, {treeFiles}) => {
    fileFound(await treeFiles.revealFile(fileId))

    return {}
  },

  'tree-file.save-copy': async ({fileId}, {treeFiles}) =>
    fileFound(await treeFiles.saveFileCopy(fileId)),

  'tree-file.thumbnail': async ({fileId}, {treeFiles}) =>
    fileFound(await treeFiles.thumbnail(fileId)),
}
