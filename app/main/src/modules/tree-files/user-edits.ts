import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {Claim, WorkingCopyRow} from './working-copies'
import type {AppEvent} from '@uz/contract/events'
import type {ChangedFile} from '@uz/contract/turns'

import {schema} from '#modules/database/main'
import {ChangedFileSchema} from '@uz/contract/turns'
import {eq} from 'drizzle-orm'
import {z} from 'zod'

import {errorOf} from './failures'
import {isEmpty} from './folder'
import {changedFiles, takeUserEditSnapshot} from './store'
import {holding} from './working-copies'

const {prompts, replies} = schema

const UserEditsSchema = z.array(ChangedFileSchema)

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
      .select({id: prompts.id, userEdits: prompts.userEdits})
      .from(replies)
      .innerJoin(prompts, eq(prompts.id, replies.promptId))
      .where(eq(replies.id, replyId))
      .get() ?? null
  )
}

/**
 * The Snapshot the folder held as the Reply finished; undefined when it
 * failed, since its writes can't be told from the user's.
 */
function filesOf(db: Database, replyId: string) {
  const row = db
    .select({commit: replies.snapshotCommit, noSnapshot: replies.noSnapshot})
    .from(replies)
    .where(eq(replies.id, replyId))
    .get()

  if (row?.commit) return row.commit

  return row?.noSnapshot === 'no-files' ? null : undefined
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
  function save(replyId: string, promptId: string, from: UserEdit) {
    db.transaction(tx => {
      tx.update(prompts)
        .set({userEdits: from.files})
        .where(eq(prompts.id, promptId))
        .run()

      tx.update(replies)
        .set({filesFrom: from.commit})
        .where(eq(replies.id, replyId))
        .run()
    })
  }

  async function userEdit(
    copy: VersionedFolder,
    promptId: string,
    from: string | null
  ): Promise<UserEdit | null> {
    if (from === null && isEmpty(copy.folder)) return null

    const commit = await takeUserEditSnapshot(git, copy, {
      promptId,
      parent: from,
    })

    if (commit === from) return null

    const changed = await changedFiles(git, copy.store, [
      {replyId: promptId, from, to: commit},
    ])

    const files = changed.get(promptId)

    return files ? {commit, files} : null
  }

  /** One that fails is reported, and the Reply goes on with none. */
  async function catchUserEdit(
    copy: VersionedFolder,
    {
      treeId,
      replyId,
      afterReply,
    }: Omit<Claim, 'parentReplyId' | 'replaced'> & {
      afterReply: string
    }
  ) {
    const from = filesOf(db, afterReply)
    const prompt = promptOf(db, replyId)

    if (from === undefined || !prompt) return

    try {
      const found = await userEdit(copy, prompt.id, from)

      if (!found) return

      save(replyId, prompt.id, found)
      publish({
        type: 'USER_EDITED',
        treeId,
        promptId: prompt.id,
        files: found.files,
      })
    } catch (error) {
      report(errorOf(error))
    }
  }

  /**
   * Queued after the Snapshot of `afterReply`, whose files the Working copy
   * held when the Reply claimed it.
   */
  async function userEditsBefore(
    row: WorkingCopyRow,
    {treeId, replyId}: Claim,
    afterReply: string
  ) {
    return queue(treeId, async () => {
      if (holding(db, treeId, replyId)?.id !== row.id) return

      await catchUserEdit(versioned(row), {treeId, replyId, afterReply})
    })
  }

  function userEditsOf(replyId: string): ChangedFile[] {
    return UserEditsSchema.parse(promptOf(db, replyId)?.userEdits ?? [])
  }

  return {userEditsBefore, userEditsOf}
}

interface UserEdit {
  commit: string
  files: ChangedFile[]
}
