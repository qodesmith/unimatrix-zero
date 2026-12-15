import type {ArchivedSession, RestoreDeps} from '#modules/archives/main'
import type {Database} from '#modules/database/main'
import type {AppEvent} from '@uz/contract/events'
import type {HostCommand} from '@uz/contract/host'
import type {ProviderId} from '@uz/contract/providers'

import {createArchives, createRestore} from '#modules/archives/main'
import {createAttachments} from '#modules/attachments/main'
import {openDatabase, schema} from '#modules/database/main'
import {createSettings} from '#modules/settings/main'
import {createStorage} from '#modules/storage/main'
import {createSystemPrompts} from '#modules/system-prompts/main'
import {createThemes} from '#modules/themes/main'
import {createTreeFiles} from '#modules/tree-files/main'
import {createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {fromPartial} from '@total-typescript/shoehorn'
import {GIB} from '@uz/contract/sizes'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {eq} from 'drizzle-orm'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {expect, inject, onTestFinished} from 'vitest'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

export const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
])

export const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])

export const PDF = new TextEncoder().encode('%PDF-1.4\nQuarterly numbers')

/** Git writes objects read-only, and Windows won't delete a read-only file. */
export function removeWritable(folder: string) {
  const entries = fs.readdirSync(folder, {recursive: true, withFileTypes: true})

  for (const entry of entries) {
    if (entry.isFile()) {
      fs.chmodSync(path.join(entry.parentPath, entry.name), 0o600)
    }
  }

  fs.rmSync(folder, {recursive: true, force: true})
}

interface SendOptions {
  attachmentIds?: string[]
  parentReplyId?: string | null
}

/**
 * One computer's app data: a database, a data folder, and the modules an
 * Archive reads and a Restore writes, removed when the test ends.
 */
export function archiveComputer() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-archives-'))

  const db: Database = openDatabase({
    file: path.join(userData, 'data', 'unimatrix.sqlite'),
    migrationsFolder,
  })

  const attachmentsDir = path.join(userData, 'attachments')
  const links = path.join(userData, 'tree-attachments')
  const hostCommands: HostCommand[] = []
  const events: AppEvent[] = []
  const forgotten: ArchivedSession[] = []
  const snapshots: Promise<void>[] = []
  const dropped = new Map<string, string>()

  const attachments = createAttachments({
    db,
    dir: attachmentsDir,
    links,
    droppedPath: () => null,
    extract: async () => ({
      type: 'read',
      format: 'pdf',
      text: 'Quarterly numbers',
      pageImages: [],
      imagesStopped: false,
    }),
  })

  const treeFiles = createTreeFiles({
    db,
    userData,
    tempDir: path.join(userData, 'file-copies'),
    desktop: fromPartial({platform: process.platform}),
    publish: () => undefined,
    onFailure: error => {
      throw error
    },
    gitProgram: () => inject('gitProgram'),
    onWaitingForGit: () => undefined,
  })

  const hosts = {
    ready: () => true,
    signedOut: () => false,
    wontStart: () => false,
    send: (_provider: ProviderId, command: HostCommand) => {
      hostCommands.push(command)
    },
  }

  const turns = createTurns({
    db,
    publish: () => undefined,
    hosts,
    vendorProgramFor: () => ({program: null, configDir: '/config'}),
    workingCopyFor: treeFiles.claimWorkingCopy,
    onRepliesDeleted: treeFiles.repliesDeleted,
    compactionSettingsFor: () => ({auto: true, threshold: null}),
    permissionMode: () => 'full-access',
    platform: 'darwin',
    sandboxFolders: {
      hiddenFolders: [],
      treesFolder: '/trees',
      workingCopiesFolder: '/working-copies',
    },
    listedModels: () => [],
    attachmentDirs: {store: attachmentsDir, links},
    now: () => new Date(),
    onTurnsChanged: () => undefined,
    onReplyFinished: finished =>
      snapshots.push(treeFiles.replyFinished(finished)),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })

  const storage = createStorage({
    db,
    userData,
    treeFiles,
    attachments,
    hosts,
    vendorProgramFor: () => fromPartial({configDir: '/config'}),
    streaming: () => false,
    desktop: fromPartial({platform: process.platform}),
    onFailure: error => {
      throw error
    },
    afterLaunch: () => undefined,
  })

  const settings = createSettings(db)
  const systemPrompts = createSystemPrompts(db, settings)
  const themes = createThemes(db, {pickSaveFile: async () => null})
  const trees = createTrees(db)

  onTestFinished(async () => {
    await Promise.all(snapshots)
    await storage.settled()
    db.$client.close()
    removeWritable(userData)
  })

  function startOf(replyId: string) {
    const started = hostCommands.find(
      command =>
        command.type === 'reply.start' && command.request.replyId === replyId
    )

    return started?.type === 'reply.start' ? started.request : null
  }

  async function send(
    treeId: string,
    {attachmentIds = [], parentReplyId = null}: SendOptions = {}
  ) {
    const sent = turns.sendPrompt({
      model: {provider: 'claude', model: 'fake'},
      treeId,
      parentReplyId,
      text: 'Hi',
      attachmentIds,
    })

    if (!sent) throw new Error('The Reply it answers is gone')

    await expect.poll(() => startOf(sent.reply.id)).not.toBeNull()

    return sent.reply.id
  }

  async function finish(treeId: string, replyId: string) {
    turns.hostEvent('claude', {
      type: 'RUN_FINISHED',
      treeId,
      replyId,
      status: 'complete',
    })
    await Promise.all(snapshots)
  }

  function newTree(title: string) {
    const {id} = trees.create(new Date(), '', DEFAULT_TREE_TOOLS)
    trees.rename(id, title)
    attachments.makeTreeLinks([id])

    return id
  }

  function keepSession(replyId: string, sessionId: string, entry: string) {
    db.update(schema.replies)
      .set({sessionId})
      .where(eq(schema.replies.id, replyId))
      .run()

    db.insert(schema.sessionEntries)
      .values({
        provider: 'claude',
        projectKey: 'project',
        sessionId,
        subpath: '',
        position: 0,
        uuid: `${entry}-uuid`,
        entry: Buffer.from(entry),
      })
      .run()
  }

  async function deleteTree(treeId: string) {
    storage.deleting({kind: 'trees', treeIds: [treeId]}, () =>
      trees.delete(treeId)
    )
    await storage.settled()
  }

  /** Saves an Archive of `target` and returns its path. */
  async function archive(
    target: Parameters<ReturnType<typeof createArchives>['save']>[0]
  ) {
    const file = path.join(userData, `saved-${Date.now()}.uzarchive`)

    await createArchives({
      db,
      trees,
      turns,
      userData,
      attachmentsDir,
      treeFiles,
      settings,
      systemPrompts,
      themes,
      desktop: {pickSaveFile: async () => file},
      now: () => new Date(),
      freeSpace: async () => 100 * GIB,
    }).save(target)

    return file
  }

  function restoring(overrides: Partial<RestoreDeps> = {}) {
    return createRestore({
      db,
      userData,
      trees,
      collections: trees.collections,
      turns,
      treeFiles,
      attachments,
      storage,
      settings,
      systemPrompts,
      themes,
      desktop: {pickFile: async () => null},
      droppedPath: fileId => dropped.get(fileId) ?? null,
      register: file => {
        const fileId = crypto.randomUUID()
        dropped.set(fileId, file)

        return fileId
      },
      publish: event => {
        events.push(event)
      },
      forgetSessions: sessions => {
        forgotten.push(...sessions)
      },
      onFailure: error => {
        throw error
      },
      freeSpace: async () => 100 * GIB,
      now: () => new Date('2026-12-14T09:00:00.000Z'),
      ...overrides,
    })
  }

  /** As a drop does: the window gets an id for the file. */
  function drop(file: string) {
    const fileId = crypto.randomUUID()
    dropped.set(fileId, file)

    return fileId
  }

  return {
    db,
    userData,
    attachmentsDir,
    attachments,
    treeFiles,
    turns,
    trees,
    settings,
    systemPrompts,
    themes,
    storage,
    hostCommands,
    events,
    forgotten,
    startOf,
    send,
    finish,
    newTree,
    keepSession,
    deleteTree,
    archive,
    restoring,
    drop,
  }
}

export type ArchiveComputer = ReturnType<typeof archiveComputer>
