import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {AfterReply, Claim, WorkingCopyRow} from './working-copies'
import type {AppEvent} from '@uz/contract/events'
import type {ChangedFile} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {UserEditSchema} from '@uz/contract/turns'
import {eq} from 'drizzle-orm'

import {changedFiles} from './changes'
import {errorOf} from './failures'
import {isEmpty} from './folder'
import {heldAfter} from './snapshot-rows'
import {takeUserEditSnapshot} from './store'
import {holding} from './working-copies'

const {prompts, replies} = schema

interface UserEditsDeps {
  db: Database
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  versioned: (row: WorkingCopyRow) => VersionedFolder
  publish: (event: AppEvent) => void
  report: (error: Error) => void
}

function promptOf(db: Database, replyId: string) {
  return (
    db
      .select({id: prompts.id, userEdit: prompts.userEdit})
      .from(replies)
      .innerJoin(prompts, eq(prompts.id, replies.promptId))
      .where(eq(replies.id, replyId))
      .get() ?? null
  )
}

function snapshotCommitOf(db: Database, replyId: string) {
  const row = db
    .select({
      snapshotCommit: replies.snapshotCommit,
      noSnapshot: replies.noSnapshot,
    })
    .from(replies)
    .where(eq(replies.id, replyId))
    .get()

  return row ? heldAfter(row) : undefined
}

/** What the user changed by hand in a Working copy between two Replies. */
export function createUserEdits({
  db,
  git,
  queue,
  versioned,
  publish,
  report,
}: UserEditsDeps) {
  function save(
    replyId: string,
    promptId: string,
    files: ChangedFile[],
    filesFrom: string | null
  ) {
    db.transaction(tx => {
      tx.update(prompts)
        .set({userEdit: files})
        .where(eq(prompts.id, promptId))
        .run()

      if (filesFrom === null) return

      tx.update(replies).set({filesFrom}).where(eq(replies.id, replyId)).run()
    })
  }

  /** `handEdits`: the folder as its Thread left the Linked folder. */
  async function takeUserEdit(
    copy: VersionedFolder,
    promptId: string,
    {from, handEdits}: {from: string | null; handEdits: string | null}
  ): Promise<UserEdit | null> {
    if (handEdits === null && from === null && isEmpty(copy.folder)) return null

    const commit =
      handEdits ??
      (await takeUserEditSnapshot(git, copy, {
        promptId,
        parent: from,
      }))

    if (commit === from) return null

    const changed = await changedFiles(git, copy.store, [
      {turnId: promptId, from, to: commit},
    ])

    const files = changed.get(promptId)

    return files ? {commit, files} : null
  }

  /**
   * One that fails is reported, and the Reply goes on with none. One made
   * after a failed Reply joins the User edit its replacing Prompt kept.
   */
  async function catchUserEdit(
    copy: VersionedFolder,
    {
      treeId,
      replyId,
      afterReply,
      handEdits,
    }: Pick<Claim, 'treeId' | 'replyId'> & {
      afterReply: AfterReply
      handEdits: string | null
    }
  ) {
    const from = afterReply.replacing
      ? afterReply.held
      : snapshotCommitOf(db, afterReply.replyId)

    const prompt = promptOf(db, replyId)

    // A failed Snapshot's writes can't be told from the user's.
    if (from === undefined || !prompt) return

    try {
      const found = await takeUserEdit(copy, prompt.id, {from, handEdits})

      if (!found) return

      const files = afterReply.replacing
        ? joined(UserEditSchema.parse(prompt.userEdit), found.files)
        : found.files

      save(
        replyId,
        prompt.id,
        files,
        afterReply.replacing ? null : found.commit
      )
      publish({type: 'USER_EDITED', treeId, promptId: prompt.id, files})
    } catch (error) {
      report(errorOf(error))
    }
  }

  /**
   * Queued after the Snapshot of `afterReply`, whose files the Working copy
   * held when the Reply claimed it. A copy filled from `row.handEdits` holds
   * those, and they are the User edit.
   */
  async function userEditBefore(
    row: WorkingCopyRow,
    {treeId, replyId}: Claim,
    afterReply: AfterReply
  ) {
    return queue(treeId, async () => {
      if (holding(db, treeId, replyId)?.id !== row.id) return

      await catchUserEdit(versioned(row), {
        treeId,
        replyId,
        afterReply,
        handEdits: row.handEdits,
      })
    })
  }

  function userEditOf(replyId: string): ChangedFile[] {
    return UserEditSchema.parse(promptOf(db, replyId)?.userEdit ?? [])
  }

  return {userEditBefore, userEditOf}
}

interface UserEdit {
  commit: string
  files: ChangedFile[]
}

/**
 * Two User edits as one, each file's change counted from before the first.
 * A failed Reply's writes between them can hide whether a file was there.
 */
function joined(before: ChangedFile[], after: ChangedFile[]) {
  const files = new Map(before.map(file => [file.path, file]))

  for (const file of after) {
    const existed = (files.get(file.path) ?? file).change !== 'created'

    if (file.change === 'deleted') {
      if (existed) files.set(file.path, file)
      else files.delete(file.path)
    } else {
      files.set(file.path, {...file, change: existed ? 'edited' : 'created'})
    }
  }

  return [...files.values()].toSorted((a, b) =>
    a.path < b.path ? -1 : Number(a.path > b.path)
  )
}
