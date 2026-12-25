import type {Attachments} from '#modules/attachments/main'
import type {TreeFiles} from '#modules/tree-files/main'
import type {ArchivedTree} from './format'
import type {ArchiveReader} from './reader'

import {isLocked} from '#modules/tree-files/main'
import fs from 'node:fs/promises'
import path from 'node:path'

import {checkLargeFile} from './checks'
import {ARCHIVE_PATHS} from './format'
import {UnreadableArchive} from './reader'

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

/** A bundle with any ref outside the app's own is refused whole. */
export async function stageStore(
  reader: ArchiveReader,
  treeFiles: Staging,
  tree: ArchivedTree,
  folder: string
): Promise<StagedStore> {
  const largeFiles: string[] = []

  for (const listed of reader.manifest.files) {
    const name = LARGE_FILE_PATH.exec(listed.path)?.groups?.name

    if (
      name === undefined ||
      listed.path !== ARCHIVE_PATHS.largeFile(tree.id, name)
    ) {
      continue
    }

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

export async function stageAttachments(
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

export function attachmentsOf(
  trees: ArchivedTree[],
  {originals, shrunk}: StagedAttachments
): StagedAttachments {
  const all = trees.flatMap(tree => tree.attachments)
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
      fs.rename(staged, target)
    )
  }

  for (const {copy, staged} of shrunk) {
    await attachments.restoreShrunk(copy, async target =>
      fs.rename(staged, target)
    )
  }
}
