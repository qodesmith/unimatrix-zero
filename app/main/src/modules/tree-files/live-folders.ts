import type {Database} from '#modules/database/main'
import type {Git} from './git'
import type {VersionedFolder} from './store'
import type {WatchFolder} from './watching'
import type {WorkingCopyRow} from './working-copies'
import type {Command} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

import fs from 'node:fs'

import {errorOf} from './failures'
import {isEmpty} from './folder'
import {folderTree, ignoredPaths, storeExists} from './store'
import {createWatching} from './watching'
import {holding, replyRunningIn} from './working-copies'

/** Linux can drop a change without saying so; a list this old stages again. */
const REUSE_MS = 10_000

interface Staged {
  key: string
  changes: number
  at: number
  tree: string | null
}

interface LiveFoldersDeps {
  db: Database
  git: Git
  queue: <T>(treeId: string, work: () => Promise<T>) => Promise<T>
  versioned: (row: WorkingCopyRow) => VersionedFolder
  publish: (event: AppEvent) => void
  report: (error: Error) => void
  watchFolder: WatchFolder | undefined
}

type ShownReply = NonNullable<
  Extract<Command, {type: 'tree-files.show'}>['shown']
>

/**
 * A leaf Reply's folder as it is now, watched while the file tree shows that
 * Reply.
 */
export function createLiveFolders({
  db,
  git,
  queue,
  versioned,
  publish,
  report,
  watchFolder,
}: LiveFoldersDeps) {
  const watching = createWatching({
    changed: treeId => {
      recheck(treeId).catch(caught => {
        report(errorOf(caught))
      })
    },
    failed: report,
    watchFolder,
  })

  let shown: ShownReply | null = null

  /** The shown leaf's folder as last staged, null when not yet. */
  let known: {tree: string | null} | null = null

  const waiting = new Map<string, Promise<string | null>>()

  /**
   * The watched leaf's last staging, still true while its watcher saw no
   * change.
   */
  let staged: Staged | null = null

  function isShown(treeId: string, replyId: string) {
    return shown?.treeId === treeId && shown.replyId === replyId
  }

  /**
   * Null unless a Working copy holds the Reply at its leaf, on disk, with no
   * Reply running there: the file tree shows none of a running Reply's folder.
   */
  function leafCopy(treeId: string, replyId: string) {
    const row = holding(db, treeId, replyId)

    if (
      !row?.filled ||
      replyRunningIn(db, row.id) ||
      (row.linked && !fs.existsSync(row.folder))
    ) {
      return null
    }

    return versioned(row)
  }

  /**
   * Before the store's first Snapshot, only the default excludes. Null when git
   * can't list them.
   */
  async function ignoredIn(copy: VersionedFolder) {
    if (!storeExists(copy.store)) return []

    try {
      return await ignoredPaths(git, copy)
    } catch (error) {
      report(errorOf(error))

      return null
    }
  }

  async function watchLeaf(
    treeId: string,
    replyId: string,
    copy: VersionedFolder
  ) {
    if (watching.watches(treeId, copy.folder)) return

    const ignored = (await ignoredIn(copy)) ?? []

    if (isShown(treeId, replyId)) watching.watch(treeId, copy.folder, ignored)
  }

  /** Null when no file tree shows. */
  function show(next: ShownReply | null) {
    if (next && isShown(next.treeId, next.replyId)) return

    shown = next
    known = null
    watching.stop()

    if (!next) return

    queue(next.treeId, async () => {
      const copy = isShown(next.treeId, next.replyId)
        ? leafCopy(next.treeId, next.replyId)
        : null

      if (copy) await watchLeaf(next.treeId, next.replyId, copy)
    }).catch(caught => {
      report(errorOf(caught))
    })
  }

  async function stage(copy: VersionedFolder) {
    if (!storeExists(copy.store) && isEmpty(copy.folder)) return null

    try {
      return await folderTree(git, copy)
    } catch (error) {
      report(errorOf(error))

      return null
    }
  }

  async function treeNow(treeId: string, replyId: string, key: string) {
    const copy = leafCopy(treeId, replyId)

    if (!copy) return null

    if (isShown(treeId, replyId)) await watchLeaf(treeId, replyId, copy)

    const changes = watching.changes()
    const at = performance.now()

    const unchanged = staged?.key === key && staged.changes === changes

    if (staged && unchanged && at - staged.at < REUSE_MS) return staged.tree

    const watched = watching.watches(treeId, copy.folder)
    const tree = await stage(copy)

    staged = watched ? {key, changes, at, tree} : null

    return tree
  }

  /**
   * Taken in the Tree's queue, so never while a Snapshot stages the same
   * index. One that fails is reported, and the files are listed as last saved.
   * Starts watching the folder while the file tree shows the Reply. Every call
   * that comes while a staging waits in the queue shares it.
   */
  async function folderNow(treeId: string, replyId: string) {
    const key = `${treeId}/${replyId}`
    const next = waiting.get(key)

    if (next) return next

    const taken = queue(treeId, async () => {
      waiting.delete(key)
      const tree = await treeNow(treeId, replyId, key)

      if (isShown(treeId, replyId)) known = {tree}

      return tree
    })

    waiting.set(key, taken)

    return taken
  }

  /**
   * A change git doesn't stage is in what it ignores, maybe only now. While git
   * can't list that, the watcher keeps skipping what it skipped.
   */
  async function ignoreAgain(treeId: string, replyId: string) {
    await queue(treeId, async () => {
      const copy = isShown(treeId, replyId) ? leafCopy(treeId, replyId) : null

      const ignored = copy ? await ignoredIn(copy) : null

      if (copy && ignored) watching.ignore(treeId, copy.folder, ignored)
    })
  }

  /** Says the folder changed only when its staged tree did. */
  async function recheck(treeId: string) {
    if (shown?.treeId !== treeId) return

    const {replyId} = shown

    // A Retry runs in the watched folder; listing its Snapshot watches it again.
    if (!leafCopy(treeId, replyId)) {
      watching.stop()

      return
    }

    const before = known
    const tree = await folderNow(treeId, replyId)

    if (!isShown(treeId, replyId)) return

    if (before === null || before.tree !== tree) {
      publish({type: 'FOLDER_CHANGED', treeId})
    } else {
      await ignoreAgain(treeId, replyId)
    }
  }

  return {
    show,
    folderNow,
    forgetFolder: watching.forget,
    treeDeleted: (treeId: string) => {
      if (shown?.treeId === treeId) show(null)
    },
    stopWatching: () => {
      show(null)
    },
  }
}
