import type {Database} from '#modules/database/main'
import type {Desktop} from './desktop'
import type {Git, GitBlobs} from './git'
import type {ListedFile} from './listing'
import type {Openable} from './opening'
import type {TreeFileOpenWith} from '@uz/contract/commands'
import type {
  TreeFile,
  TreeFileDetails,
  TreeFileId,
} from '@uz/contract/tree-files'

import {schema} from '#modules/database/main'
import {and, eq} from 'drizzle-orm'
import {createHash, randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {endsThread} from './folder-rows'
import {largeFileIn, placeLargeFiles, startOfFile} from './large-files'
import {listFolder, listSnapshot} from './listing'
import {
  cloneOrCopy,
  createCopies,
  hasExecuteBit,
  inWorkingCopy,
} from './location'
import {openWith, reveal} from './opening'
import {SAMPLE_BYTES, isLinkMode, mediaTypeOf, previewOf} from './preview'
import {heldAfter} from './snapshot-rows'

const {replies} = schema

const GONE_FROM_DISK =
  'This Reply’s files are no longer in its folder. Open this version instead.'

const FILE_MANAGERS: Partial<
  Record<NodeJS.Platform, TreeFileDetails['fileManager']>
> = {darwin: 'finder', win32: 'explorer'}

export interface FilesContext {
  db: Database
  git: Git
  blobs: () => GitBlobs
  storeOf: (treeId: string) => string
  folderOfReply: (treeId: string, replyId: string) => string | null
  /**
   * The tree of the Reply's folder as it is now, taken in the Tree's queue;
   * null when it has no files or a Working copy no longer holds the Reply.
   */
  folderNow: (treeId: string, replyId: string) => Promise<string | null>
  settled: (treeId: string) => Promise<void>
  /** Null with no Snapshot to count from. */
  changesCountFrom: (treeId: string, replyId: string) => string | null
  /** Non-null while the Reply is the Linked folder's head. */
  linkedHead: (
    treeId: string,
    replyId: string
  ) => {linkSnapshot: string | null} | null
  tempDir: string
  desktop: Desktop
}

interface Known extends ListedFile {
  id: TreeFileId
  treeId: string
  replyId: string
}

function idOf(replyId: string, filePath: string): TreeFileId {
  return createHash('sha256')
    .update(`${replyId}\0${filePath}`)
    .digest('hex')
    .slice(0, 32)
}

function asTreeFile({id, path: filePath, size, change}: Known): TreeFile {
  return {id, path: filePath, size, change}
}

export function createSnapshotFiles(context: FilesContext) {
  const {db, git} = context
  const known = new Map<TreeFileId, Known>()
  const copies = createCopies(context.tempDir, context.blobs)

  function replyOf(treeId: string, replyId: string) {
    return db
      .select({
        status: replies.status,
        snapshotCommit: replies.snapshotCommit,
        noSnapshot: replies.noSnapshot,
      })
      .from(replies)
      .where(and(eq(replies.id, replyId), eq(replies.treeId, treeId)))
      .get()
  }

  /** At the leaf of its Thread, its Working copy holds its files. */
  function replyOnDisk(treeId: string, replyId: string) {
    const reply = replyOf(treeId, replyId)

    return (
      reply !== undefined &&
      reply.status !== 'streaming' &&
      context.folderOfReply(treeId, replyId) !== null
    )
  }

  async function snapshotFiles(
    treeId: string,
    replyId: string,
    own: string | null
  ) {
    const linked = context.linkedHead(treeId, replyId)?.linkSnapshot

    // Until a Reply runs there, the folder is shown as it was linked.
    if (linked) {
      return listSnapshot(git, context.storeOf(treeId), {
        commit: linked,
        parent: null,
        own: false,
      })
    }

    const above = context.changesCountFrom(treeId, replyId)
    const commit = own ?? above

    if (commit === null) return []

    return listSnapshot(git, context.storeOf(treeId), {
      commit,
      parent: above,
      own: own !== null,
    })
  }

  function heldOnDisk(
    treeId: string,
    replyId: string,
    reply: NonNullable<ReturnType<typeof replyOf>>
  ) {
    const linked = context.linkedHead(treeId, replyId)?.linkSnapshot

    if (linked) return linked

    return heldAfter(reply)
  }

  /** At its Thread's leaf, the files are listed as the folder holds them now. */
  async function filesOf(
    treeId: string,
    replyId: string,
    reply: NonNullable<ReturnType<typeof replyOf>>
  ) {
    const listed = await snapshotFiles(treeId, replyId, reply.snapshotCommit)
    const base = heldOnDisk(treeId, replyId, reply)

    if (base === undefined || !replyOnDisk(treeId, replyId)) return listed

    const tree = await context.folderNow(treeId, replyId)

    if (tree === null) return listed

    return listFolder(git, context.storeOf(treeId), {tree, base, listed})
  }

  /** Only called for a Reply `replyOnDisk` found on disk. */
  function folderOf(file: Known) {
    const folder = context.folderOfReply(file.treeId, file.replyId)

    if (folder === null) throw new Error(GONE_FROM_DISK)

    return folder
  }

  function knownFile(id: TreeFileId) {
    const file = known.get(id)
    const reply = file && replyOf(file.treeId, file.replyId)

    if (!file || !reply) return null

    return {
      file,
      onDisk:
        file.change !== 'deleted' && replyOnDisk(file.treeId, file.replyId),
    }
  }

  function keptLargeFileOf(file: Known) {
    if (file.largeHash === null) return null

    const kept = largeFileIn(context.storeOf(file.treeId), file.largeHash)

    return fs.existsSync(kept) ? kept : null
  }

  /**
   * A large file's bytes are in its kept copy or, until a Snapshot keeps it,
   * in the Tree's folder. Null for any other file.
   */
  function largeBytesOf(file: Known) {
    if (file.largeHash === null) return null

    return (
      keptLargeFileOf(file) ?? inWorkingCopy(folderOf(file), file.path).file
    )
  }

  async function sampleOf(file: Known) {
    if (isLinkMode(file.mode)) return Buffer.alloc(0)

    const large = largeBytesOf(file)

    if (large !== null) return startOfFile(large, SAMPLE_BYTES)

    return context
      .blobs()
      .start(context.storeOf(file.treeId), file.blob, SAMPLE_BYTES)
  }

  async function kindOf(file: Known) {
    return previewOf({
      name: file.path,
      mode: file.mode,
      size: file.size,
      sample: await sampleOf(file),
    })
  }

  async function copyOf(file: Known) {
    return copies.copyOf(
      context.storeOf(file.treeId),
      {blob: file.blob, cloneFrom: largeBytesOf(file)},
      file.path
    )
  }

  /** A kept large file is served as it is, read-only, with no copy. */
  async function servedPathOf(file: Known) {
    return keptLargeFileOf(file) ?? copyOf(file)
  }

  async function openable(id: TreeFileId): Promise<Openable | null> {
    const found = knownFile(id)

    if (!found) return null

    const {file, onDisk} = found

    return {
      ...(await kindOf(file)),
      path: file.path,
      onDisk,
      locate: async () => {
        if (!onDisk) return {file: await copyOf(file), executable: false}

        const {file: real, stat} = inWorkingCopy(folderOf(file), file.path)

        return {file: real, executable: hasExecuteBit(stat)}
      },
    }
  }

  async function saveFile(file: Known, target: string) {
    const large = largeBytesOf(file)

    if (large === null) {
      await context
        .blobs()
        .write(context.storeOf(file.treeId), file.blob, target)

      return
    }

    // The user's chosen file, which the dialog already agreed to replace.
    fs.rmSync(target, {force: true})
    await cloneOrCopy(large, target)
    fs.chmodSync(target, 0o644)
  }

  async function writeSnapshot(treeId: string, commit: string, target: string) {
    const indexes = path.join(context.tempDir, 'indexes')
    fs.mkdirSync(indexes, {recursive: true, mode: 0o700})

    const checkout = {folder: target, index: path.join(indexes, randomUUID())}
    const store = context.storeOf(treeId)

    try {
      await git({store, checkout}, ['read-tree', commit])
      await git({store, checkout}, [
        '-c',
        'core.symlinks=false',
        'checkout-index',
        '--all',
      ])
      await placeLargeFiles(git, {store, folder: target}, commit)
    } finally {
      fs.rmSync(checkout.index, {force: true})
    }
  }

  function modifiedOf(file: Known) {
    try {
      const {stat} = inWorkingCopy(folderOf(file), file.path)

      return stat.mtime.toISOString()
    } catch {
      return null
    }
  }

  return {
    async describeFile(id: TreeFileId): Promise<TreeFileDetails | null> {
      const found = knownFile(id)

      if (!found) return null

      const {file, onDisk} = found
      const kind = await kindOf(file)

      return {
        ...asTreeFile(file),
        ...kind,
        onDisk,
        inLinkedFolder:
          onDisk && context.linkedHead(file.treeId, file.replyId) !== null,
        editor: onDisk && !kind.link ? context.desktop.editor() : null,
        quickLook: context.desktop.platform === 'darwin' && !kind.link,
        fileManager: FILE_MANAGERS[context.desktop.platform] ?? 'other',
        modified: onDisk ? modifiedOf(file) : null,
      }
    },

    /**
     * For `uzfile://`: serves a stored file or a read-only copy, never a
     * Working copy's own file; a large file no Snapshot has kept yet is copied
     * from the Tree's folder.
     */
    async servedFile(id: TreeFileId) {
      const file = knownFile(id)?.file

      if (!file) return null

      const {preview, tooLarge} = await kindOf(file)

      return {
        path: await servedPathOf(file),
        preview,
        mediaType: mediaTypeOf(file.path),
        tooLarge,
      }
    },

    /** False for an id never listed; rejects with why it won't open. */
    async openFile(id: TreeFileId, how: TreeFileOpenWith) {
      const found = await openable(id)

      if (found) await openWith(context.desktop, found, how)

      return found !== null
    },

    async revealFile(id: TreeFileId) {
      const found = await openable(id)

      if (found) await reveal(context.desktop, found)

      return found !== null
    },

    async saveFileCopy(id: TreeFileId) {
      const file = knownFile(id)?.file

      if (!file) return null

      const target = await context.desktop.pickSaveFile(
        path.posix.basename(file.path)
      )

      if (target === null) return {saved: false}

      await saveFile(file, target)

      return {saved: true}
    },

    async saveFilesCopy(treeId: string, replyId: string) {
      const reply = replyOf(treeId, replyId)

      if (!reply) return null

      const commit =
        reply.snapshotCommit ?? context.changesCountFrom(treeId, replyId)

      if (commit === null) throw new Error('This Turn has no files to save.')

      const target = await context.desktop.pickFolder('Save Here')

      if (target === null) return {saved: false}

      if (fs.readdirSync(target).some(name => name !== '.DS_Store')) {
        throw new Error(
          'That folder already has files in it. Pick an empty folder, or make a new one.'
        )
      }

      await writeSnapshot(treeId, commit, target)

      return {saved: true}
    },

    /** Null for an id never listed. Like a preview, it reads the Snapshot. */
    async thumbnail(id: TreeFileId) {
      const file = knownFile(id)?.file

      if (!file) return null

      if (context.desktop.platform !== 'darwin' || isLinkMode(file.mode)) {
        return {dataUrl: null}
      }

      try {
        return {dataUrl: await context.desktop.thumbnail(await copyOf(file))}
      } catch {
        return {dataUrl: null}
      }
    },

    async listFiles(treeId: string, replyId: string) {
      await context.settled(treeId)

      const reply = replyOf(treeId, replyId)

      if (!reply) return null

      const listed = await filesOf(treeId, replyId, reply)

      const files = listed.map(file => {
        const entry = {...file, id: idOf(replyId, file.path), treeId, replyId}
        known.set(entry.id, entry)

        return asTreeFile(entry)
      })

      return {
        files,
        onDisk: replyOnDisk(treeId, replyId),
        endsThread: endsThread(db, treeId, replyId),
      }
    },
  }
}
