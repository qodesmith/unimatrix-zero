import type {Attachments} from '#modules/attachments/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {Missing} from './compare'
import type {ArchivedTree} from './format'
import type {ArchiveReader} from './reader'

import {isLocked, onceUnlocked} from '#modules/tree-files/main'
import fs from 'node:fs/promises'
import path from 'node:path'

import {checkLargeFile} from './checks'
import {ARCHIVE_PATHS} from './format'
import {UnreadableArchive} from './reader'
import {restoreFailure} from './restore-failures'

const OWN_REFS = 'refs/uz/'

const LARGE_FILE_PATH = /^trees\/[^/]+\/large-files\/(?<name>[^/]+)$/u

export type StagedStore = Awaited<ReturnType<TreeFiles['stageStore']>>

type Staging = Pick<TreeFiles, 'bundleHeads' | 'stageStore'>

/**
 * Only refs the Tree's rows name are kept: a Reply started after the Archive's
 * check may have added others.
 */
function isKnown(tree: ArchivedTree, ref: string, commit: string) {
  const [kind, id] = ref.slice(OWN_REFS.length).split('/')

  switch (kind) {
    case 'replies':
      return tree.replies.some(reply => reply.id === id)
    case 'user-edits':
      return tree.prompts.some(prompt => prompt.id === id)
    case 'links':
      return tree.workingCopies.some(row => row.id === id)
    case 'swaps':
      return tree.workingCopies.some(
        row => row.linkSnapshot === commit || row.handEdits === commit
      )
    case undefined:
    default:
      return false
  }
}

async function notTheApps<T>(work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    // A locked file on this computer says nothing about the Archive.
    if (isLocked(error)) throw error

    throw new UnreadableArchive(undefined, error)
  }
}

function largeFilesIn(reader: ArchiveReader, treeId: string) {
  return reader.manifest.files.flatMap(listed => {
    const name = LARGE_FILE_PATH.exec(listed.path)?.groups?.name

    return name !== undefined &&
      listed.path === ARCHIVE_PATHS.largeFile(treeId, name)
      ? [{name, listed}]
      : []
  })
}

/** A bundle with any ref outside the app's own is refused whole. */
async function stageStore(
  reader: ArchiveReader,
  treeFiles: Staging,
  tree: ArchivedTree,
  folder: string
): Promise<StagedStore> {
  const largeFiles: string[] = []

  for (const {name, listed} of largeFilesIn(reader, tree.id)) {
    checkLargeFile(name, listed.sha256)
    const target = path.join(folder, `${tree.id}-large`, name)
    await fs.mkdir(path.dirname(target), {recursive: true})
    await reader.extract(listed.path, target)
    largeFiles.push(target)
  }

  if (!reader.has(ARCHIVE_PATHS.bundle(tree.id))) {
    return notTheApps(async () =>
      treeFiles.stageStore(tree.id, {bundle: null, refs: [], largeFiles})
    )
  }

  const bundle = path.join(folder, `${tree.id}.bundle`)
  await reader.extract(ARCHIVE_PATHS.bundle(tree.id), bundle)

  const heads = await notTheApps(async () => treeFiles.bundleHeads(bundle))

  if (heads.some(({ref}) => !ref.startsWith(OWN_REFS))) {
    throw new UnreadableArchive()
  }

  const refs = heads
    .filter(({ref, commit}) => isKnown(tree, ref, commit))
    .map(({ref}) => ref)

  return notTheApps(async () =>
    treeFiles.stageStore(tree.id, {bundle, refs, largeFiles})
  )
}

/** A locked file costs only its own Tree, so it is returned, not thrown. */
export async function stagedOrLocked(
  reader: ArchiveReader,
  treeFiles: Staging,
  tree: ArchivedTree,
  folder: string
) {
  try {
    return await stageStore(reader, treeFiles, tree, folder)
  } catch (error) {
    if (error instanceof Error && isLocked(error)) return error

    throw error
  }
}

type ShrunkCopy = NonNullable<ArchivedTree['attachments'][number]['shrunk']>

export interface StagedAttachments {
  originals: {sha256: string; names: string[]; staged: string}[]
  shrunk: {copy: ShrunkCopy; staged: string}[]
}

async function unzipUnder(
  reader: ArchiveReader,
  archived: string,
  folder: string
) {
  const target = path.join(folder, archived)
  await fs.mkdir(path.dirname(target), {recursive: true})
  await reader.extract(archived, target)

  return target
}

async function stageAttachments(
  reader: ArchiveReader,
  trees: ArchivedTree[],
  folder: string
): Promise<StagedAttachments> {
  const names = new Map<string, Set<string>>()
  const all = trees.flatMap(tree => tree.attachments)
  const result: StagedAttachments = {originals: [], shrunk: []}

  for (const {sha256, name} of all) {
    if (sha256 !== null)
      names.set(sha256, (names.get(sha256) ?? new Set()).add(name))
  }

  for (const [sha256, named] of names) {
    const archived = ARCHIVE_PATHS.attachment(sha256)

    // Gone from disk when the Archive was made: the row stays, missing.
    if (!reader.has(archived)) continue

    result.originals.push({
      sha256,
      names: [...named],
      staged: await unzipUnder(reader, archived, folder),
    })
  }

  const shrunk = new Map<string, ShrunkCopy>()

  for (const {shrunk: copy} of all) {
    if (copy)
      shrunk.set(ARCHIVE_PATHS.shrunk(copy.sha256, copy.mediaType), copy)
  }

  for (const [archived, copy] of shrunk) {
    if (!reader.has(archived)) continue

    result.shrunk.push({
      copy,
      staged: await unzipUnder(reader, archived, folder),
    })
  }

  return result
}

/** A file still locked here stops every Tree, before anything is written. */
export async function stageAttachmentsOrFail(
  reader: ArchiveReader,
  trees: ArchivedTree[],
  folder: string
) {
  try {
    return await stageAttachments(reader, trees, folder)
  } catch (error) {
    if (!(error instanceof Error && isLocked(error))) throw error

    throw restoreFailure(
      trees.map(tree => ({tree, error})),
      {trees: 0, settings: false}
    )
  }
}

/** What the Archive holds of each Tree and this computer lacks. */
export async function treesLacking(
  reader: ArchiveReader,
  trees: ArchivedTree[],
  {
    treeFiles,
    attachments,
  }: {
    treeFiles: Pick<TreeFiles, 'lacksFiles'>
    attachments: Pick<Attachments, 'hasOriginal' | 'hasShrunk'>
  }
) {
  async function lacksAttachment({
    sha256,
    name,
    shrunk,
  }: ArchivedTree['attachments'][number]) {
    if (
      sha256 !== null &&
      reader.has(ARCHIVE_PATHS.attachment(sha256)) &&
      !(await attachments.hasOriginal(sha256, name))
    ) {
      return true
    }

    return (
      shrunk !== null &&
      reader.has(ARCHIVE_PATHS.shrunk(shrunk.sha256, shrunk.mediaType)) &&
      !(await attachments.hasShrunk(shrunk.sha256, shrunk.mediaType))
    )
  }

  const lacking = new Map<string, Missing>()

  for (const tree of trees) {
    const archived = {
      store: reader.has(ARCHIVE_PATHS.bundle(tree.id)),
      largeFiles: largeFilesIn(reader, tree.id).map(({name}) => name),
    }

    if (treeFiles.lacksFiles(tree.id, archived)) {
      lacking.set(tree.id, 'files')
    } else if (
      (await Promise.all(tree.attachments.map(lacksAttachment))).includes(true)
    ) {
      lacking.set(tree.id, 'attachments')
    }
  }

  return lacking
}

export function attachmentsOf(
  tree: ArchivedTree,
  {originals, shrunk}: StagedAttachments
): StagedAttachments {
  const all = tree.attachments
  const kept = new Set(all.map(({sha256}) => sha256))
  const keptShrunk = new Set(all.map(attachment => attachment.shrunk?.sha256))

  return {
    originals: originals.filter(({sha256}) => kept.has(sha256)),
    shrunk: shrunk.filter(({copy}) => keptShrunk.has(copy.sha256)),
  }
}

export async function restoreAttachmentFiles(
  attachments: Pick<Attachments, 'restoreOriginal' | 'restoreShrunk'>,
  {originals, shrunk}: StagedAttachments
) {
  for (const {sha256, names, staged} of originals) {
    await attachments.restoreOriginal(sha256, names, async target =>
      onceUnlocked(async () => fs.rename(staged, target))
    )
  }

  for (const {copy, staged} of shrunk) {
    await attachments.restoreShrunk(copy, async target =>
      onceUnlocked(async () => fs.rename(staged, target))
    )
  }
}
