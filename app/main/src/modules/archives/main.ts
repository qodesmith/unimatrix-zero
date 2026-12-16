import type {Database, ReadOnlyDatabase} from '#modules/database/main'
import type {SettingsStore} from '#modules/settings/main'
import type {SystemPrompts} from '#modules/system-prompts/main'
import type {Themes} from '#modules/themes/main'
import type {Desktop, TreeFiles} from '#modules/tree-files/main'
import type {Trees} from '#modules/trees/main'
import type {Turns} from '#modules/turns/main'
import type {ArchiveManifest} from './format'
import type {ArchiveEntry} from './zip'
import type {ArchiveContents, ArchiveTarget} from '@uz/contract/archives'

import {openReadView} from '#modules/database/main'
import {freeOn} from '#modules/disk-space/main'
import {safeName, saving} from '#modules/exports/main'
import {ARCHIVE_EXTENSION, notEnoughSpace} from '@uz/contract/archives'
import {fitsOnDisk} from '@uz/contract/sizes'
import {treeName} from '@uz/contract/trees'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import {
  ARCHIVE_FORMAT_ID,
  ARCHIVE_FORMAT_VERSION,
  ARCHIVE_PATHS,
  ArchivedSystemPromptLibrarySchema,
  ArchivedThemesSchema,
} from './format'
import {planTrees} from './plan'
import {OwnFilesUnreadable} from './unreadable'
import {fileEntry, jsonEntry, sizeOfEntries, writeZip} from './zip'

export type {ArchivedSession} from './format'

export type {Restore, RestoreDeps} from './restore'

export {createRestore} from './restore'

export {createForgetting} from './forgetting'

export {OwnFilesUnreadable} from './unreadable'

export interface ArchivesDeps {
  db: Database
  trees: Pick<Trees, 'get' | 'list'>
  turns: Pick<Turns, 'streaming'>
  userData: string
  attachmentsDir: string
  treeFiles: Pick<TreeFiles, 'bundleStore' | 'largeFilesSize' | 'storeSize'>
  settings: Pick<SettingsStore, 'read'>
  systemPrompts: Pick<SystemPrompts, 'list'>
  themes: Pick<Themes, 'list'>
  desktop: Pick<Desktop, 'pickSaveFile'>
  now: () => Date
  freeSpace?: (folder: string) => Promise<number>
}

export type Archives = ReturnType<typeof createArchives>

/** `saving` would blame the place picked for a read that failed. */
async function savingArchive(write: () => Promise<void>) {
  try {
    await saving('Archive', write)
  } catch (error) {
    if (error instanceof Error && error.cause instanceof OwnFilesUnreadable) {
      throw error.cause
    }

    throw error
  }
}

function day(at: Date) {
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const date = String(at.getDate()).padStart(2, '0')

  return `${at.getFullYear()}-${month}-${date}`
}

/** Settings, the System prompt library and Themes: never sign-ins or tokens. */
function appDataEntries({settings, systemPrompts, themes}: ArchivesDeps) {
  return [
    jsonEntry(ARCHIVE_PATHS.settings, settings.read()),
    jsonEntry(
      ARCHIVE_PATHS.systemPromptLibrary,
      ArchivedSystemPromptLibrarySchema.parse(
        systemPrompts.list().entries.filter(({preset}) => !preset)
      )
    ),
    jsonEntry(
      ARCHIVE_PATHS.themes,
      ArchivedThemesSchema.parse(themes.list().filter(({builtIn}) => !builtIn))
    ),
  ]
}

/** One Tree, or every Tree plus the app's own data (ADR 0011). */
export function createArchives(deps: ArchivesDeps) {
  const {userData, treeFiles, desktop, now} = deps
  const freeSpace = deps.freeSpace ?? freeOn

  function treeIdsOf(target: ArchiveTarget) {
    if (target.kind === 'everything') {
      return deps.trees.list().map(({id}) => id)
    }

    return deps.trees.get(target.treeId) ? [target.treeId] : null
  }

  function nameOf(target: ArchiveTarget) {
    if (target.kind === 'everything') {
      return `Unimatrix Zero ${day(now())}${ARCHIVE_EXTENSION}`
    }

    const tree = deps.trees.get(target.treeId)

    return `${safeName(tree ? treeName(tree) : '', 'Tree')}${ARCHIVE_EXTENSION}`
  }

  async function plan(db: ReadOnlyDatabase, target: ArchiveTarget) {
    const treeIds = treeIdsOf(target)

    if (treeIds === null) return null

    const planned = await planTrees({...deps, db}, treeIds)
    const appData = target.kind === 'everything' ? appDataEntries(deps) : null

    const parts = {
      ...planned.parts,
      appData: appData ? sizeOfEntries(appData) : null,
    }

    const total = Object.values(parts).reduce<number>(
      (sum, n) => sum + (n ?? 0),
      0
    )

    return {
      documents: planned.documents,
      entries: [...planned.entries, ...(appData ?? [])],
      parts,
      total,
      needed: total + planned.storeBytes,
      missingAttachments: planned.missingAttachments,
    }
  }

  async function bundles(treeIds: string[], folder: string) {
    const entries: ArchiveEntry[] = []

    for (const treeId of treeIds) {
      const file = path.join(folder, `${treeId}.bundle`)

      const bundled = await treeFiles.bundleStore(treeId, file)

      if (bundled) {
        const {size} = await fs.stat(file)
        entries.push(fileEntry(ARCHIVE_PATHS.bundle(treeId), file, size))

        for (const large of bundled.largeFiles) {
          entries.push(
            fileEntry(
              ARCHIVE_PATHS.largeFile(treeId, large.hash),
              large.file,
              large.size
            )
          )
        }
      }
    }

    return entries
  }

  async function write(
    target: ArchiveTarget,
    planned: NonNullable<Awaited<ReturnType<typeof plan>>>,
    file: string
  ) {
    const part = path.join(path.dirname(file), `.${randomUUID()}.part`)
    const folder = `${part}s`
    await fs.mkdir(folder)

    function manifestOf(files: ArchiveManifest['files']): ArchiveManifest {
      return {
        id: ARCHIVE_FORMAT_ID,
        version: ARCHIVE_FORMAT_VERSION,
        kind: target.kind,
        createdAt: now().toISOString(),
        dataFolder: userData,
        trees: planned.documents.map(({id, title}) => ({id, title})),
        files,
      }
    }

    try {
      const stores = await bundles(
        planned.documents.map(({id}) => id),
        folder
      )

      await writeZip(part, [...planned.entries, ...stores], manifestOf)
      await fs.rename(part, file)
    } finally {
      await fs.rm(part, {force: true})
      await fs.rm(folder, {recursive: true, force: true})
    }
  }

  return {
    /** Null when the Tree is gone. */
    async contents(target: ArchiveTarget): Promise<ArchiveContents | null> {
      const view = openReadView(deps.db)

      try {
        const planned = await plan(view.db, target)

        if (!planned) return null

        return {
          name: nameOf(target),
          trees: planned.documents.length,
          parts: planned.parts,
          total: planned.total,
          needed: planned.needed,
          free: await freeSpace(userData),
          missingAttachments: planned.missingAttachments,
        }
      } finally {
        view.close()
      }
    },

    /** Null when the Tree is gone. */
    async save(target: ArchiveTarget) {
      const treeIds = treeIdsOf(target)

      if (treeIds === null) return null

      if (deps.turns.streaming().some(({treeId}) => treeIds.includes(treeId))) {
        throw new Error('Wait for the Reply to finish, then archive.')
      }

      // Taken while nothing streams, so no session holds more than its Tree knows.
      const view = openReadView(deps.db)

      try {
        const file = await desktop.pickSaveFile(nameOf(target))

        if (file === null) return {saved: false}

        const planned = await plan(view.db, target)

        if (!planned) return null

        const free = await freeSpace(path.dirname(file))

        if (!fitsOnDisk(planned.needed, free)) {
          throw new Error(
            `Not enough space there: ${notEnoughSpace(planned.needed, free)}`
          )
        }

        await savingArchive(async () => write(target, planned, file))

        return {saved: true}
      } finally {
        view.close()
      }
    },
  }
}
