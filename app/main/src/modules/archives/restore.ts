import type {Attachments} from '#modules/attachments/main'
import type {Database} from '#modules/database/main'
import type {SettingsStore} from '#modules/settings/main'
import type {Storage} from '#modules/storage/main'
import type {SystemPrompts} from '#modules/system-prompts/main'
import type {Themes} from '#modules/themes/main'
import type {Desktop, TreeFiles} from '#modules/tree-files/main'
import type {Trees} from '#modules/trees/main'
import type {Turns} from '#modules/turns/main'
import type {ArchivedSession, ArchivedTree} from './format'
import type {ArchiveReader} from './reader'
import type {AppData} from './restore-app-data'
import type {RestoreFailure} from './restore-failures'
import type {StagedAttachments, StagedStore} from './restore-files'
import type {RestoredSession} from './restore-sessions'
import type {RestorePreview, RestoreRequest} from '@uz/contract/archives'
import type {AppEvent} from '@uz/contract/events'
import type {Collection} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {freeOn} from '#modules/disk-space/main'
import {sessionKey} from '#modules/sessions/main'
import {errorOf, isLocked, newCopyFolder} from '#modules/tree-files/main'
import {ARCHIVE_EXTENSION, restoreNotEnoughSpace} from '@uz/contract/archives'
import {fitsOnDisk} from '@uz/contract/sizes'
import {eq} from 'drizzle-orm'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import {checkAttachmentFiles, checkTree} from './checks'
import {compareTrees, keptLinkOf} from './compare'
import {ARCHIVE_PATHS, ArchivedTreeSchema} from './format'
import {readArchive, UnreadableArchive} from './reader'
import {insertLibraryAndThemes, readAppData} from './restore-app-data'
import {restoreFailure, WAIT_FOR_REPLY} from './restore-failures'
import {
  attachmentsOf,
  restoreAttachmentFiles,
  stageAttachments,
  stageStore,
  treesLackingFiles,
} from './restore-files'
import {
  archivedPermissions,
  ownModesHere,
  switchTreesToGlobal,
  withKeptPermissions,
} from './restore-permissions'
import {insertTree} from './restore-rows'
import {insertSessions, readSessions, replaceSessions} from './restore-sessions'
import {bytesNeeded} from './restore-space'
import {uniqueSessions} from './sessions'

const {trees} = schema

const REOPEN =
  'Unimatrix Zero lost track of that Archive. Open it again to restore it.'

export interface RestoreDeps {
  db: Database
  userData: string
  trees: Pick<Trees, 'get'>
  collections: {list: () => Collection[]}
  turns: Pick<Turns, 'streaming'>
  treeFiles: Pick<
    TreeFiles,
    | 'bundleHeads'
    | 'stageStore'
    | 'dropStagedStore'
    | 'restoreStore'
    | 'lacksFiles'
  >
  attachments: Pick<
    Attachments,
    | 'hasOriginal'
    | 'hasShrunk'
    | 'restoreOriginal'
    | 'restoreShrunk'
    | 'rebuildExtractions'
    | 'makeTreeLinks'
  >
  storage: Pick<Storage, 'replacing'>
  settings: Pick<SettingsStore, 'read' | 'update'>
  systemPrompts: Pick<SystemPrompts, 'list'>
  themes: Pick<Themes, 'list'>
  desktop: Pick<Desktop, 'pickFile'>
  droppedPath: (fileId: string) => string | null
  register: (file: string) => string | null
  publish: (event: AppEvent) => void
  forgetSessions: (sessions: ArchivedSession[]) => void
  onFailure: (error: Error) => void
  freeSpace?: (folder: string) => Promise<number>
  now: () => Date
}

export type Restore = ReturnType<typeof createRestore>

async function treesOf(reader: ArchiveReader) {
  const read: ArchivedTree[] = []
  checkAttachmentFiles(reader.manifest.files)

  for (const {id} of reader.manifest.trees) {
    const tree = await reader.json(ARCHIVE_PATHS.tree(id), ArchivedTreeSchema)

    if (!tree) throw new UnreadableArchive()

    checkTree(tree, id)
    read.push(tree)
  }

  return read
}

async function reading<T>(
  file: string,
  read: (reader: ArchiveReader) => Promise<T>
) {
  const reader = await readArchive(file)

  try {
    return await read(reader)
  } finally {
    reader.close()
  }
}

function keyOf({provider, sessionId}: ArchivedSession) {
  return sessionKey(provider, sessionId)
}

export function createRestore(deps: RestoreDeps) {
  const {db, userData, treeFiles, attachments, publish, now} = deps
  const freeSpace = deps.freeSpace ?? freeOn
  const opened = new Map<string, string>()
  const waiting = new Set<string>()

  /** Trees written without all their files, which Restore again must not skip. */
  const unfinished = new Map<string, Set<string>>()

  function announceWaiting() {
    for (const fileId of waiting) publish({type: 'ARCHIVE_OPENED', fileId})
  }

  async function preview(file: string): Promise<RestorePreview> {
    return reading(file, async reader => {
      const archived = await treesOf(reader)
      const compared = await comparedWith(reader, archived)
      const here = new Set(compared.same.map(({treeId}) => treeId))
      const appData = await readAppData(reader)
      const hasSettings = appData !== null
      const archiveId = randomUUID()
      opened.set(archiveId, file)

      return {
        archiveId,
        name: path.basename(file),
        createdAt: reader.manifest.createdAt,
        ...compared,
        hasSettings,
        globalMode: {
          here: deps.settings.read().permissionMode,
          archived: appData?.settings.permissionMode ?? null,
        },
        archivedPermissions: archivedPermissions(archived, compared),
        ownModesHere: ownModesHere(db),
        needed: bytesNeeded(
          reader,
          archived.filter(({id}) => !here.has(id)),
          hasSettings
        ),
        free: await freeSpace(userData),
      }
    })
  }

  async function comparedWith(reader: ArchiveReader, archived: ArchivedTree[]) {
    const lacking = await treesLackingFiles(reader, archived, {
      treeFiles,
      attachments,
    })

    return compareTrees(db, archived, lacking)
  }

  async function chosen(
    reader: ArchiveReader,
    archived: ArchivedTree[],
    {archiveId, useArchived}: RestoreRequest
  ) {
    const {added, different} = await comparedWith(reader, archived)
    const adding = new Set(added.map(({treeId}) => treeId))
    const again = unfinished.get(archiveId)

    const replacing = new Set(
      different
        .filter(
          ({treeId, archivedOnly, localOnly}) =>
            useArchived.includes(treeId) ||
            (archivedOnly + localOnly === 0 && again?.has(treeId))
        )
        .map(({treeId}) => treeId)
    )

    return {
      writing: archived.filter(({id}) => adding.has(id) || replacing.has(id)),
      replacing: [...replacing],
    }
  }

  function writeRows(
    tree: ArchivedTree,
    replacing: string[],
    sessions: RestoredSession[]
  ) {
    const keptLink = keptLinkOf(db, tree)
    const own = new Set(tree.sessions.map(keyOf))

    deps.storage.replacing(replacing, () => {
      db.transaction(tx => {
        for (const treeId of replacing) {
          tx.delete(trees).where(eq(trees.id, treeId)).run()
        }

        replaceSessions(tx, uniqueSessions(tree.sessions))
        insertTree(tx, tree, {
          keptLink,
          copyFolder: () => newCopyFolder(userData, tree.id),
          now: now(),
        })
        insertSessions(
          tx,
          sessions.filter(session => own.has(keyOf(session)))
        )
      })
    })
  }

  /**
   * Each Tree on its own, so one that fails costs the others nothing. A Tree
   * can be both written and failed: its attachments come after its rows, or a
   * cleanup would take them for unused.
   */
  async function writeTrees(
    staged: {tree: ArchivedTree; store: StagedStore | Error}[],
    replacing: string[],
    {files, sessions}: {files: StagedAttachments; sessions: RestoredSession[]}
  ) {
    const written: ArchivedTree[] = []
    const failures: RestoreFailure[] = []

    for (const {tree, store} of staged) {
      const replaced = replacing.filter(id => id === tree.id)

      try {
        if (store instanceof Error) throw store

        await treeFiles.restoreStore(tree.id, store, {
          check: () => waitForReply(replaced),
          writeRows: () => writeRows(tree, replaced, sessions),
        })
        written.push(tree)
        await restoreAttachmentFiles(attachments, attachmentsOf(tree, files))
        attachments.makeTreeLinks([tree.id])
      } catch (error) {
        failures.push({tree, error: errorOf(error)})
      }
    }

    return {written, failures}
  }

  /** Returns the Trees switched to the global mode. */
  function useAppData(
    appData: AppData,
    writing: ArchivedTree[],
    {switchToGlobal}: RestoreRequest
  ) {
    const from = deps.settings.read().permissionMode

    const switched = db.transaction(tx => {
      insertLibraryAndThemes(tx, appData, now())

      return switchTreesToGlobal(tx, switchToGlobal, {
        written: writing.map(({id}) => id),
        from,
        to: appData.settings.permissionMode,
      })
    })

    publish({
      type: 'SETTINGS_CHANGED',
      settings: deps.settings.update(appData.settings),
    })
    publish({
      type: 'SYSTEM_PROMPTS_CHANGED',
      systemPrompts: deps.systemPrompts.list(),
    })
    publish({type: 'THEMES_CHANGED', themes: deps.themes.list()})

    return switched
  }

  async function rebuildExtractions(writing: ArchivedTree[]) {
    try {
      await attachments.rebuildExtractions(writing.map(({id}) => id))
    } catch (error) {
      deps.onFailure(errorOf(error))
    }
  }

  function announce(
    writing: ArchivedTree[],
    replacing: string[],
    switched: string[]
  ) {
    publish({type: 'COLLECTIONS_CHANGED', collections: deps.collections.list()})

    for (const {id} of writing) {
      const tree = deps.trees.get(id)

      if (!tree) continue

      publish(
        replacing.includes(id)
          ? {type: 'TREE_CHANGED', tree}
          : {type: 'TREE_CREATED', tree}
      )
    }

    for (const id of switched) {
      const tree = deps.trees.get(id)

      if (tree) publish({type: 'TREE_CHANGED', tree})
    }
  }

  function waitForReply(replacing: string[]) {
    if (deps.turns.streaming().some(({treeId}) => replacing.includes(treeId))) {
      throw new Error(WAIT_FOR_REPLY)
    }
  }

  async function stagedOrLocked(
    reader: ArchiveReader,
    tree: ArchivedTree,
    folder: string
  ) {
    try {
      return await stageStore(reader, treeFiles, tree, folder)
    } catch (error) {
      if (error instanceof Error && isLocked(error)) return error

      throw error
    }
  }

  async function write(reader: ArchiveReader, request: RestoreRequest) {
    const archived = await treesOf(reader)
    const appData = request.useSettings ? await readAppData(reader) : null
    const picked = await chosen(reader, archived, request)
    const {replacing} = picked

    const globalMode =
      appData?.settings.permissionMode ?? deps.settings.read().permissionMode

    const writing = picked.writing.map(tree =>
      withKeptPermissions(tree, request, globalMode)
    )

    const free = await freeSpace(userData)
    const needed = bytesNeeded(reader, writing, appData !== null)

    if (!fitsOnDisk(needed, free)) {
      throw new Error(restoreNotEnoughSpace(needed, free))
    }

    waitForReply(replacing)

    // Provider sessions name each attachment by its path under the data
    // folder, so elsewhere they are rebuilt from the Thread instead.
    const sessions =
      reader.manifest.dataFolder === userData
        ? await readSessions(reader, writing)
        : []

    const staging = await fs.mkdtemp(path.join(userData, '.restoring-'))
    const staged: {tree: ArchivedTree; store: StagedStore | Error}[] = []

    try {
      for (const tree of writing) {
        staged.push({
          tree,
          store: await stagedOrLocked(reader, tree, staging),
        })
      }

      const files = await stageAttachments(reader, writing, staging)

      // A Reply may have started while the files were staged.
      waitForReply(replacing)

      const {written, failures} = await writeTrees(staged, replacing, {
        files,
        sessions,
      })

      const switched = appData ? useAppData(appData, writing, request) : []

      deps.forgetSessions(uniqueSessions(written.flatMap(t => t.sessions)))

      announce(written, replacing, switched)

      await rebuildExtractions(written)

      const failed = new Set(failures.map(({tree}) => tree.id))
      unfinished.set(request.archiveId, failed)

      if (failures.length > 0) {
        throw restoreFailure(
          failures,
          written.filter(({id}) => !failed.has(id)).length
        )
      }

      return {restored: written.length}
    } finally {
      for (const {tree} of staged) {
        await treeFiles.dropStagedStore(tree.id)
      }

      await fs
        .rm(staging, {recursive: true, force: true})
        .catch(error => deps.onFailure(errorOf(error)))
    }
  }

  return {
    async pick() {
      const file = await deps.desktop.pickFile({
        name: 'Archive',
        extensions: [ARCHIVE_EXTENSION.slice(1)],
      })

      return {fileId: file === null ? null : deps.register(file)}
    },

    systemOpened(file: string) {
      if (!file.toLowerCase().endsWith(ARCHIVE_EXTENSION)) return

      const fileId = deps.register(file)

      if (fileId === null) return

      waiting.add(fileId)
      announceWaiting()
    },

    windowConnected: announceWaiting,

    async open(fileId: string) {
      waiting.delete(fileId)
      const file = deps.droppedPath(fileId)

      if (file === null) throw new Error(REOPEN)

      return preview(file)
    },

    async restore(request: RestoreRequest) {
      const file = opened.get(request.archiveId)

      if (file === undefined) throw new Error(REOPEN)

      return reading(file, async reader => write(reader, request))
    },
  }
}
