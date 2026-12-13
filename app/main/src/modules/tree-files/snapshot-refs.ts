import type {Database} from '#modules/database/main'
import type {Git} from './git'

import {schema} from '#modules/database/main'
import {eq} from 'drizzle-orm'

const {replies, workingCopies} = schema

export const INDEX_REFS = 'refs/uz/indexes/'
export const REPLY_REFS = 'refs/uz/replies/'
export const USER_EDIT_REFS = 'refs/uz/user-edits/'

export interface TurnIds {
  promptIds: ReadonlySet<string>
  replyIds: ReadonlySet<string>
}

export const NO_TURNS: TurnIds = {promptIds: new Set(), replyIds: new Set()}

export interface SnapshotRef {
  commit: string
  ref: string
}

export async function snapshotRefs(
  git: Git,
  store: string,
  prefixes: string[]
): Promise<SnapshotRef[]> {
  const listed = await git({store}, [
    'for-each-ref',
    '--format=%(objectname) %(refname)',
    ...prefixes,
  ])

  return listed
    .split('\n')
    .filter(line => line !== '')
    .map(line => {
      const [commit = '', ref = ''] = line.split(' ')

      return {commit, ref}
    })
}

export function inTurns({promptIds, replyIds}: TurnIds, ref: string) {
  if (ref.startsWith(REPLY_REFS)) {
    return replyIds.has(ref.slice(REPLY_REFS.length))
  }

  return (
    ref.startsWith(USER_EDIT_REFS) &&
    promptIds.has(ref.slice(USER_EDIT_REFS.length))
  )
}

/**
 * A Reply can count its changes from another's Snapshot, and a Working copy
 * keeps the folder it left: those commits stay while their row does.
 */
export function namedCommits(db: Database, treeId: string, except: TurnIds) {
  const fromReplies = db
    .select({
      id: replies.id,
      snapshotCommit: replies.snapshotCommit,
      filesFrom: replies.filesFrom,
    })
    .from(replies)
    .where(eq(replies.treeId, treeId))
    .all()
    .filter(({id}) => !except.replyIds.has(id))
    .flatMap(({snapshotCommit, filesFrom}) => [snapshotCommit, filesFrom])

  const fromCopies = db
    .select({
      headReplyId: workingCopies.headReplyId,
      linkSnapshot: workingCopies.linkSnapshot,
      handEdits: workingCopies.handEdits,
    })
    .from(workingCopies)
    .where(eq(workingCopies.treeId, treeId))
    .all()
    .filter(({headReplyId}) => !except.replyIds.has(headReplyId ?? ''))
    .flatMap(({linkSnapshot, handEdits}) => [linkSnapshot, handEdits])

  return new Set(
    [...fromReplies, ...fromCopies].filter(commit => commit !== null)
  )
}
