import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {WorkingCopyRow} from './working-copies'
import type {AppEvent} from '@uz/contract/events'

import {schema} from '#modules/database/main'
import {and, eq, isNull, ne} from 'drizzle-orm'
import fs from 'node:fs'

import {changedFiles} from './changes'
import {errorOf} from './failures'
import {isEmpty} from './folder'
import {changesFrom, snapshotRows} from './snapshot-rows'
import {storeExists, takeSnapshot} from './store'

const {replies} = schema

interface ReplySnapshotsDeps {
  db: Database
  git: Git
  versioned: (row: WorkingCopyRow) => VersionedFolder
  publish: (event: AppEvent) => void
  report: (error: Error) => void
}

/** Each Reply's Snapshot: its Working copy's files as the Reply finished. */
export function createReplySnapshots({
  db,
  git,
  versioned,
  publish,
  report,
}: ReplySnapshotsDeps) {
  function notSaved(treeId: string, replyId: string, marked: boolean) {
    if (marked) publish({type: 'FILES_NOT_SAVED', treeId, replyId})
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

  /**
   * Only the Working copy that held the Reply's files when the Snapshot was
   * queued can save them: a Reply that runs there next waits for the queue.
   */
  async function snapshot(
    treeId: string,
    replyId: string,
    row: WorkingCopyRow | null
  ) {
    if (!row?.filled || (row.linked && !fs.existsSync(row.folder))) {
      notSaved(treeId, replyId, !!save(replyId, {noSnapshot: 'failed'}))

      return
    }

    const copy = versioned(row)

    if (!storeExists(copy.store) && isEmpty(copy.folder)) {
      save(replyId, {noSnapshot: 'no-files'})

      return
    }

    const parent = changesFrom(snapshotRows(db, treeId))(replyId)
    const commit = await takeSnapshot(git, copy, {replyId, parent})
    const saved = save(replyId, {snapshotCommit: commit, noSnapshot: null})

    if (!saved || commit === parent) return

    const changed = await changedFiles(git, copy.store, [
      {turnId: replyId, from: parent, to: commit},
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
      const marked = db
        .update(replies)
        .set({noSnapshot: 'failed'})
        .where(
          and(
            eq(replies.id, replyId),
            ne(replies.status, 'streaming'),
            isNull(replies.snapshotCommit)
          )
        )
        .returning({id: replies.id})
        .get()

      notSaved(treeId, replyId, marked !== undefined)
      report(errorOf(error))
    }
  }

  return {snapshotReporting}
}
