import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'
import type {Git} from './git'
import type {WorkingFolder} from './section'
import type {SnapshotPair, VersionedFolder} from './store'
import type {Claim, WorkingCopyRow, Writer} from './working-copies'
import type {AppEvent} from '@uz/contract/events'
import type {Reply} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {and, eq, isNull, ne} from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'

import {createSnapshotFiles} from './files'
import {
  branchFoldersOf,
  folderOf,
  removeWorkingCopy,
  storesFolderOf,
} from './folder'
import {createGit, createGitBlobs} from './git'
import {bringLeftOut} from './ignored'
import {runSetup} from './setup'
import {changedFiles, checkOut, storeExists, takeSnapshot} from './store'
import {
  claimWorkingCopy,
  holding,
  removeHeadless,
  saveNotes,
  sourceOf,
} from './working-copies'

export type {Desktop} from './desktop'

export type {WorkingFolder} from './section'

export {clearCopies} from './location'

export {withAppSections} from './section'

export {storesFolderOf, treesFolderOf, workingCopiesFolderOf} from './folder'

const {prompts, replies, trees} = schema

export interface TreeFilesDeps {
  db: Database
  userData: string
  tempDir: string
  desktop: Desktop
  publish: (event: AppEvent) => void
  onFailure: (error: Error) => void
  gitProgram: () => string | null
  onWaitingForGit: () => void
}

/** Where a Reply runs, and what its files section says once it may start. */
export interface ClaimedWorkingCopy {
  id: string
  folder: string
  /** Rejects when the folder could not be filled; a value when nothing waits. */
  ready: Promise<WorkingFolder> | WorkingFolder
}

class GitMissingError extends Error {
  override message =
    'The Tree’s files can’t be read until the app’s git is in place.'
}

function parentSnapshots(rows: SnapshotRow[]) {
  const byId = new Map(rows.map(row => [row.replyId, row]))

  return (replyId: string): string | null => {
    let above = byId.get(byId.get(replyId)?.parentReplyId ?? '')

    while (above?.snapshotCommit === null) {
      above = byId.get(above.parentReplyId ?? '')
    }

    return above?.snapshotCommit ?? null
  }
}

function snapshotRows(db: Database, treeId: string) {
  return db
    .select({
      replyId: replies.id,
      parentReplyId: prompts.parentReplyId,
      snapshotCommit: replies.snapshotCommit,
    })
    .from(replies)
    .innerJoin(prompts, eq(prompts.id, replies.promptId))
    .where(eq(replies.treeId, treeId))
    .all()
}

type SnapshotRow = ReturnType<typeof snapshotRows>[number]

function setupCommandOf(db: Database, treeId: string) {
  return (
    db
      .select({command: trees.setupCommand})
      .from(trees)
      .where(eq(trees.id, treeId))
      .get()?.command ?? null
  )
}

export type TreeFiles = ReturnType<typeof createTreeFiles>

/** The store of Snapshots beside the Tree's folder is never named to the AI. */
export function createTreeFiles({
  db,
  userData,
  tempDir,
  desktop,
  publish,
  onFailure,
  gitProgram,
  onWaitingForGit,
}: TreeFilesDeps) {
  function program() {
    const found = gitProgram()

    if (!found) throw new GitMissingError()

    return found
  }

  async function git(...call: Parameters<Git>) {
    return createGit(program(), process.env)(...call)
  }

  function report(error: unknown) {
    if (error instanceof GitMissingError) onWaitingForGit()
    else onFailure(error instanceof Error ? error : new Error(String(error)))
  }

  const snapshotting = new Map<string, Promise<void>>()

  function storeOf(treeId: string) {
    return path.join(storesFolderOf(userData), `${treeId}.git`)
  }

  function versioned(row: WorkingCopyRow): VersionedFolder {
    const store = storeOf(row.treeId)

    return {
      store,
      folder: folderOf(userData, row),
      index: path.join(store, 'uz-indexes', row.id),
    }
  }

  /** A Retry already running writes its own once it finishes. */
  function save(
    replyId: string,
    saved: Pick<typeof replies.$inferInsert, 'snapshotCommit' | 'noSnapshot'>
  ) {
    return db
      .update(replies)
      .set(saved)
      .where(and(eq(replies.id, replyId), ne(replies.status, 'streaming')))
      .returning({id: replies.id})
      .get()
  }

  function isEmpty(folder: string) {
    return !fs.existsSync(folder) || fs.readdirSync(folder).length === 0
  }

  /**
   * Only the Working copy that held the Reply's files when the Snapshot was
   * queued can save them: a Reply that runs there next waits for the queue.
   */
  async function snapshot(
    treeId: string,
    replyId: string,
    row: WorkingCopyRow | null
  ) {
    if (!row) {
      save(replyId, {noSnapshot: 'failed'})

      return
    }

    const copy = versioned(row)

    if (!storeExists(copy.store) && isEmpty(copy.folder)) {
      save(replyId, {noSnapshot: 'no-files'})

      return
    }

    const parent = parentSnapshots(snapshotRows(db, treeId))(replyId)
    const commit = await takeSnapshot(git, copy, {replyId, parent})
    const saved = save(replyId, {snapshotCommit: commit, noSnapshot: null})

    if (!saved || commit === parent) return

    const changed = await changedFiles(git, copy.store, [
      {replyId, from: parent, to: commit},
    ])

    const files = changed.get(replyId)

    if (files) publish({type: 'FILES_CHANGED', treeId, replyId, files})
  }

  /** A Snapshot that fails never fails the Reply or the Turns it belongs to. */
  async function snapshotReporting(
    treeId: string,
    replyId: string,
    row: WorkingCopyRow | null
  ) {
    try {
      await snapshot(treeId, replyId, row)
    } catch (error) {
      db.update(replies)
        .set({noSnapshot: 'failed'})
        .where(
          and(
            eq(replies.id, replyId),
            ne(replies.status, 'streaming'),
            isNull(replies.snapshotCommit)
          )
        )
        .run()

      report(error)
    }
  }

  function missesSnapshot(replyId: string) {
    const row = db
      .select({
        status: replies.status,
        snapshotCommit: replies.snapshotCommit,
        noSnapshot: replies.noSnapshot,
      })
      .from(replies)
      .where(eq(replies.id, replyId))
      .get()

    return (
      row !== undefined &&
      row.status !== 'streaming' &&
      row.snapshotCommit === null &&
      row.noSnapshot !== 'no-files'
    )
  }

  /** Work that fails rejects its own promise and never the next work's. */
  async function queue(treeId: string, work: () => Promise<void>) {
    const before = snapshotting.get(treeId) ?? Promise.resolve()
    const taken = before.then(work)

    const settled: Promise<void> = taken
      .catch(() => undefined)
      .finally(() => {
        if (snapshotting.get(treeId) === settled) snapshotting.delete(treeId)
      })

    snapshotting.set(treeId, settled)

    return taken
  }

  /**
   * Settles once the Tree has no Snapshot in progress, first taking the
   * parent Reply's if it misses one. Never rejects.
   */
  function snapshotsBefore(
    row: WorkingCopyRow,
    parentReplyId: string | null
  ): Promise<void> | null {
    const {treeId} = row

    if (parentReplyId !== null && missesSnapshot(parentReplyId)) {
      return queue(treeId, async () => {
        if (missesSnapshot(parentReplyId)) {
          await snapshotReporting(treeId, parentReplyId, row)
        }
      })
    }

    return snapshotting.get(treeId) ?? null
  }

  /** The Tree's first Working copy starts empty, with nothing to wait for. */
  function readyToReuse(row: WorkingCopyRow, parentReplyId: string | null) {
    const waiting = snapshotsBefore(row, parentReplyId)

    return waiting ? waiting.then(() => notesOf(row)) : notesOf(row)
  }

  function notesOf(row: WorkingCopyRow): WorkingFolder {
    const folder = folderOf(userData, row)

    return {
      folder,
      branches: branchFoldersOf(userData, row.treeId),
      missing: row.missingFiles.filter(
        entry => !fs.existsSync(path.join(folder, ...entry.split('/')))
      ),
      setupFailure: row.setupFailure,
    }
  }

  async function leftOutBrought(
    row: WorkingCopyRow,
    parentReplyId: string | null
  ) {
    const source = sourceOf(db, parentReplyId)
    const store = storeOf(row.treeId)

    if (!source || source.id === row.id || !storeExists(store)) return []

    try {
      return await bringLeftOut(git, {
        store,
        from: folderOf(userData, source),
        to: folderOf(userData, row),
        platform: desktop.platform,
      })
    } catch (error) {
      report(error)

      return []
    }
  }

  /** From the files of the Reply it answers, or the nearest one above. */
  async function fill(row: WorkingCopyRow, parentReplyId: string | null) {
    await queue(row.treeId, async () => {
      if (parentReplyId === null) return

      const own = db
        .select({commit: replies.snapshotCommit})
        .from(replies)
        .where(eq(replies.id, parentReplyId))
        .get()?.commit

      const commit =
        own ?? parentSnapshots(snapshotRows(db, row.treeId))(parentReplyId)

      if (commit) await checkOut(git, versioned(row), commit)
    })

    const missingFiles = await leftOutBrought(row, parentReplyId)
    const command = setupCommandOf(db, row.treeId)

    const setupFailure =
      command === null
        ? null
        : await runSetup(desktop.platform, command, folderOf(userData, row))

    saveNotes(db, row.id, {missingFiles, setupFailure})

    return notesOf({...row, missingFiles, setupFailure})
  }

  /**
   * Its folders go once the rows are saved. A folder that can't be removed
   * only takes up space.
   */
  function removeGone(tx: Writer, treeId: string) {
    const gone = removeHeadless(tx, treeId)

    setImmediate(() => {
      for (const row of gone) {
        fs.rmSync(path.join(storeOf(treeId), 'uz-indexes', row.id), {
          force: true,
        })
        removeWorkingCopy(userData, row.folder).catch(report)
      }
    })
  }

  function claimIn(tx: Writer, claim: Claim) {
    const {row, made} = claimWorkingCopy(tx, userData, claim)
    const folder = folderOf(userData, row)

    removeGone(tx, claim.treeId)
    fs.mkdirSync(folder, {recursive: true, mode: 0o700})

    return {row, made, folder}
  }

  const files = createSnapshotFiles({
    db,
    git,
    blobs: () => createGitBlobs(program(), process.env),
    storeOf,
    folderHolding: (treeId, replyId) => {
      const row = holding(db, treeId, replyId)

      return row && folderOf(userData, row)
    },
    settled: async treeId => snapshotting.get(treeId),
    snapshotAbove: (treeId, replyId) =>
      parentSnapshots(snapshotRows(db, treeId))(replyId),
    tempDir,
    desktop,
  })

  return {
    ...files,

    /** Null once no Working copy holds the Reply. */
    folderOfReply(treeId: string, replyId: string) {
      const row = holding(db, treeId, replyId)

      return row && folderOf(userData, row)
    },

    /**
     * A Thread goes on in its own Working copy; a Fork, a Retry whose copy
     * moved on and the Tree's first Prompt get a new one. Call it once the
     * Reply is saved, before it starts.
     */
    claimWorkingCopy(claim: Claim, tx?: Writer): ClaimedWorkingCopy {
      const {row, made, folder} = tx
        ? claimIn(tx, claim)
        : db.transaction(own => claimIn(own, claim))

      const ready =
        made && row.folder !== `trees/${row.treeId}`
          ? fill(row, claim.parentReplyId)
          : readyToReuse(row, claim.parentReplyId)

      return {id: row.id, folder, ready}
    },

    /** After Turns are deleted: their Working copies go with their leaves. */
    repliesDeleted(treeId: string) {
      removeGone(db, treeId)
    },

    async replyFinished({treeId, replyId}: {treeId: string; replyId: string}) {
      const row = holding(db, treeId, replyId)

      return queue(treeId, async () => snapshotReporting(treeId, replyId, row))
    },

    /**
     * Run at launch, after streaming Replies are marked interrupted and before
     * any Reply writes into a folder. Never rejects.
     */
    async takeMissedSnapshots() {
      const missed = db
        .select({treeId: replies.treeId, replyId: replies.id})
        .from(replies)
        .where(
          and(
            ne(replies.status, 'streaming'),
            isNull(replies.snapshotCommit),
            isNull(replies.noSnapshot)
          )
        )
        .orderBy(replies.createdAt)
        .all()

      await Promise.all(
        missed.map(async ({treeId, replyId}) => {
          const row = holding(db, treeId, replyId)

          return queue(treeId, async () =>
            snapshotReporting(treeId, replyId, row)
          )
        })
      )
    },

    async withChangedFiles(treeId: string, listed: Reply[]): Promise<Reply[]> {
      await snapshotting.get(treeId)

      const store = storeOf(treeId)

      if (!storeExists(store)) return listed

      const rows = snapshotRows(db, treeId)
      const parentOf = parentSnapshots(rows)

      const pairs = rows.flatMap(
        ({replyId, snapshotCommit}): SnapshotPair[] => {
          const from = parentOf(replyId)

          return snapshotCommit === null || snapshotCommit === from
            ? []
            : [{replyId, from, to: snapshotCommit}]
        }
      )

      try {
        const changed = await changedFiles(git, store, pairs)

        return listed.map(reply => ({
          ...reply,
          files: changed.get(reply.id) ?? [],
        }))
      } catch (error) {
        report(error)

        return listed
      }
    },
  }
}
