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
import type {StagedAttachments, StagedStore} from './restore-files'
import type {RestoredSession} from './restore-sessions'
import type {RestorePreview, RestoreRequest} from '@uz/contract/archives'
import type {AppEvent} from '@uz/contract/events'
import type {PermissionMode} from '@uz/contract/permissions'
import type {Collection} from '@uz/contract/trees'

import {schema} from '#modules/database/main'
import {newCopyFolder} from '#modules/tree-files/main'
import {
  ARCHIVE_EXTENSION,
  archiveFits,
  restoreNotEnoughSpace,
} from '@uz/contract/archives'
import {eq} from 'drizzle-orm'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import {checkAttachmentFiles, checkTree} from './checks'
import {compareTrees, keptLinkOf} from './compare'
import {ARCHIVE_PATHS, ArchivedTreeSchema} from './format'
import {freeOn} from './free-space'
import {UnreadableArchive, readArchive} from './reader'
import {insertLibraryAndThemes, readAppData} from './restore-app-data'
import {
  restoreAttachmentFiles,
  stageAttachments,
  stageStore,
} from './restore-files'
import {
  archivedPermissions,
  ownModesHere,
  switchTreesToGlobal,
  withKeptPermissions,
} from './restore-permissions'
import {insertTree} from './restore-rows'
import {insertSessions, readSessions, replaceSessions} from './restore-sessions'
import {uniqueSessions} from './sessions'

const {trees} = schema

const REOPEN =
  'Unimatrix Zero lost track of that Archive. Open it again to restore it.'

const WAIT_FOR_REPLY = 'Wait for the Reply to finish, then restore.'

export interface RestoreDeps {
  db: Database
  userData: string
  trees: Pick<Trees, 'get'>
  collections: {list: () => Collection[]}
  turns: Pick<Turns, 'streaming'>
  treeFiles: Pick<
    TreeFiles,
    'bundleHeads' | 'stageStore' | 'dropStagedStore' | 'restoreStore'
  >
  attachments: Pick<
    Attachments,
    'restoreOriginal' | 'restoreShrunk' | 'rebuildExtractions' | 'makeTreeLinks'
  >
  storage: Pick<Storage, 'replacing'>
  settings: Pick<SettingsStore, 'read' | 'update'>
  systemPrompts: Pick<SystemPrompts, 'list'>
  themes: Pick<Themes, 'list'>
  desktop: Pick<Desktop, 'pickFile'>
  droppedPath: (fileId: string) => string | null
  /** Gives a path the system opened the app with an id, as a dropped file. */
  register: (file: string) => string | null
  publish: (event: AppEvent) => void
  /** The Providers' own copies of sessions this computer had, now replaced. */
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

/**
 * The files these Trees and the Settings unzip to, each attachment and session
 * once, plus a copy of each store as it is fetched.
 */
function bytesNeeded(
  reader: ArchiveReader,
  writing: ArchivedTree[],
  withSettings: boolean
) {
  const files = new Set(
    withSettings
      ? [
          ARCHIVE_PATHS.settings,
          ARCHIVE_PATHS.systemPromptLibrary,
          ARCHIVE_PATHS.themes,
        ]
      : []
  )

  const folders = writing.map(({id}) => `trees/${id}/`)

  for (const listed of reader.manifest.files) {
    if (folders.some(folder => listed.path.startsWith(folder))) {
      files.add(listed.path)
    }
  }

  for (const tree of writing) {
    for (const {sha256, shrunk} of tree.attachments) {
      if (sha256 !== null) files.add(ARCHIVE_PATHS.attachment(sha256))

      if (shrunk) {
        files.add(ARCHIVE_PATHS.shrunk(shrunk.sha256, shrunk.mediaType))
      }
    }

    for (const {provider, sessionId} of tree.sessions) {
      files.add(ARCHIVE_PATHS.session(provider, sessionId))
    }
  }

  return [...files, ...writing.map(({id}) => ARCHIVE_PATHS.bundle(id))].reduce(
    (sum, file) => sum + reader.sizeOf(file),
    0
  )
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

/** Shows what a Restore would write, then writes the choices made (ADR 0011). */
export function createRestore(deps: RestoreDeps) {
  const {db, userData, treeFiles, attachments, publish, now} = deps
  const freeSpace = deps.freeSpace ?? freeOn
  const opened = new Map<string, string>()
  /** Opened by the system, waiting for the window to ask for its preview. */
  const waiting = new Set<string>()

  function announceWaiting() {
    for (const fileId of waiting) publish({type: 'ARCHIVE_OPENED', fileId})
  }

  async function preview(file: string): Promise<RestorePreview> {
    return reading(file, async reader => {
      const archived = await treesOf(reader)
      const compared = compareTrees(db, archived)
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

  function chosen(archived: ArchivedTree[], useArchived: string[]) {
    const {added, different} = compareTrees(db, archived)
    const adding = new Set(added.map(({treeId}) => treeId))

    const replacing = new Set(
      different
        .map(({treeId}) => treeId)
        .filter(treeId => useArchived.includes(treeId))
    )

    return {
      writing: archived.filter(({id}) => adding.has(id) || replacing.has(id)),
      replacing: [...replacing],
    }
  }

  /** The Trees here it switched to the global mode. */
  function writeRows(
    writing: ArchivedTree[],
    replacing: string[],
    sessions: {archived: ArchivedSession[]; restored: RestoredSession[]},
    switching: {treeIds: string[]; to: PermissionMode | null}
  ) {
    const from = deps.settings.read().permissionMode

    const kept = new Map(writing.map(tree => [tree.id, keptLinkOf(db, tree)]))

    return deps.storage.replacing(replacing, () =>
      db.transaction(tx => {
        for (const treeId of replacing) {
          tx.delete(trees).where(eq(trees.id, treeId)).run()
        }

        replaceSessions(tx, sessions.archived)

        for (const tree of writing) {
          insertTree(tx, tree, {
            keptLink: kept.get(tree.id) ?? null,
            copyFolder: () => newCopyFolder(userData, tree.id),
            now: now(),
          })
        }

        insertSessions(tx, sessions.restored)

        return switching.to === null
          ? []
          : switchTreesToGlobal(tx, switching.treeIds, {
              written: writing.map(({id}) => id),
              from,
              to: switching.to,
            })
      })
    )
  }

  async function putBackFiles(
    writing: ArchivedTree[],
    staged: {attachments: StagedAttachments; stores: Map<string, StagedStore>}
  ) {
    await restoreAttachmentFiles(attachments, staged.attachments)
    attachments.makeTreeLinks(writing.map(({id}) => id))

    for (const tree of writing) {
      const store = staged.stores.get(tree.id)

      if (store) await treeFiles.restoreStore(tree.id, store)
    }
  }

  function useAppData(appData: AppData) {
    db.transaction(tx => insertLibraryAndThemes(tx, appData, now()))

    publish({
      type: 'SETTINGS_CHANGED',
      settings: deps.settings.update(appData.settings),
    })
    publish({
      type: 'SYSTEM_PROMPTS_CHANGED',
      systemPrompts: deps.systemPrompts.list(),
    })
    publish({type: 'THEMES_CHANGED', themes: deps.themes.list()})
  }

  /** A file that can't be read again stays without, as when it was added. */
  async function rebuildExtractions(writing: ArchivedTree[]) {
    try {
      await attachments.rebuildExtractions(writing.map(({id}) => id))
    } catch (error) {
      deps.onFailure(error instanceof Error ? error : new Error(String(error)))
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

  async function write(reader: ArchiveReader, request: RestoreRequest) {
    const archived = await treesOf(reader)
    const appData = request.useSettings ? await readAppData(reader) : null
    const picked = chosen(archived, request.useArchived)
    const {replacing} = picked

    const globalMode =
      appData?.settings.permissionMode ?? deps.settings.read().permissionMode

    const writing = picked.writing.map(tree =>
      withKeptPermissions(tree, request, globalMode)
    )

    const free = await freeSpace(userData)
    const needed = bytesNeeded(reader, writing, appData !== null)

    if (!archiveFits(needed, free)) {
      throw new Error(restoreNotEnoughSpace(needed, free))
    }

    waitForReply(replacing)

    const archivedSessions = uniqueSessions(
      writing.flatMap(tree => tree.sessions)
    )

    // Provider sessions name each attachment by its path under the data
    // folder, so elsewhere they are rebuilt from the Thread instead.
    const restored =
      reader.manifest.dataFolder === userData
        ? await readSessions(reader, writing)
        : []

    const staging = await fs.mkdtemp(path.join(userData, '.restoring-'))
    const stores = new Map<string, StagedStore>()

    try {
      for (const tree of writing) {
        stores.set(tree.id, await stageStore(reader, treeFiles, tree, staging))
      }

      const files = await stageAttachments(reader, writing, staging)

      // A Reply may have started while the files were staged.
      waitForReply(replacing)

      const switched = writeRows(
        writing,
        replacing,
        {archived: archivedSessions, restored},
        {
          treeIds: request.switchToGlobal,
          to: appData?.settings.permissionMode ?? null,
        }
      )

      if (appData) useAppData(appData)

      deps.forgetSessions(archivedSessions)
      await putBackFiles(writing, {attachments: files, stores})
      announce(writing, replacing, switched)

      await rebuildExtractions(writing)

      return {restored: writing.length}
    } finally {
      for (const treeId of stores.keys()) {
        await treeFiles.dropStagedStore(treeId)
      }

      await fs.rm(staging, {recursive: true, force: true})
    }
  }

  return {
    /** Its `fileId` is null when the user cancels the open dialog. */
    async pick() {
      const file = await deps.desktop.pickFile({
        name: 'Archive',
        extensions: [ARCHIVE_EXTENSION.slice(1)],
      })

      return {fileId: file === null ? null : deps.register(file)}
    },

    /** A double-clicked Archive, or one the app was started with. */
    systemOpened(file: string) {
      if (!file.toLowerCase().endsWith(ARCHIVE_EXTENSION)) return

      const fileId = deps.register(file)

      if (fileId === null) return

      waiting.add(fileId)
      announceWaiting()
    },

    /** A window that connects late still hears of each Archive waiting. */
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
