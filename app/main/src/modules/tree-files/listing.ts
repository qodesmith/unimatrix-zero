import type {Git} from './git'
import type {TreeFile} from '@uz/contract/tree-files'

import {mayBePointer, pointersAmong} from './large-files'

interface Entry {
  mode: string
  blob: string
  size: number
  largeHash: string | null
}

export interface ListedFile extends Entry {
  path: string
  change: TreeFile['change']
}

/** `<mode> blob <object> <size>\t<path>`, the size padded with spaces. */
const LONG_ENTRY = /^(\d+) blob ([\da-f]+) +(\d+)\t(.+)$/su

async function entriesOf(git: Git, store: string, commit: string | null) {
  if (commit === null) return new Map<string, Entry>()

  const output = await git({store}, ['ls-tree', '-r', '-z', '--long', commit])

  const entries = new Map(
    output.split('\0').flatMap(line => {
      const [, mode, blob, size, filePath] = LONG_ENTRY.exec(line) ?? []

      return mode && blob && size && filePath
        ? [
            [
              filePath,
              {mode, blob, size: Number(size), largeHash: null},
            ] as const,
          ]
        : []
    })
  )

  return withLargeFiles(git, store, entries)
}

async function withLargeFiles(
  git: Git,
  store: string,
  entries: Map<string, Entry>
) {
  const pointers = await pointersAmong(git, store, [
    ...new Set(
      [...entries.values()].flatMap(({blob, size}) =>
        mayBePointer(size) ? [blob] : []
      )
    ),
  ])

  for (const entry of entries.values()) {
    const large = pointers.get(entry.blob)

    if (large) Object.assign(entry, {size: large.size, largeHash: large.hash})
  }

  return entries
}

/**
 * As `changedFiles` decides: a file whose mode alone changed has the same
 * contents, so the Reply left it as it was.
 */
function changeOf(entry: Entry, before: Entry | undefined): TreeFile['change'] {
  if (!before) return 'created'

  return before.blob === entry.blob ? null : 'edited'
}

/** `parent` null is no files at all; `own` false lists `commit` unchanged. */
export async function listSnapshot(
  git: Git,
  store: string,
  {commit, parent, own}: {commit: string; parent: string | null; own: boolean}
): Promise<ListedFile[]> {
  const [entries, parentEntries] = await Promise.all([
    entriesOf(git, store, commit),
    own ? entriesOf(git, store, parent) : new Map<string, Entry>(),
  ])

  const kept = [...entries].map(([filePath, entry]) => ({
    mode: entry.mode,
    blob: entry.blob,
    size: entry.size,
    largeHash: entry.largeHash,
    path: filePath,
    change: own ? changeOf(entry, parentEntries.get(filePath)) : null,
  }))

  const deleted = [...parentEntries].flatMap(([filePath, entry]) =>
    entries.has(filePath)
      ? []
      : [{...entry, path: filePath, change: 'deleted' as const}]
  )

  return byPath([...kept, ...deleted])
}

function byPath(files: ListedFile[]) {
  return files.toSorted((a, b) =>
    a.path < b.path ? -1 : Number(a.path > b.path)
  )
}

/**
 * The folder as `tree` holds it now, over the listing of the Snapshot `base`
 * it held when the Reply finished: a file the user changed since shows the
 * user's change, and every other the Reply's.
 */
export async function listFolder(
  git: Git,
  store: string,
  {
    tree,
    base,
    listed,
  }: {tree: string; base: string | null; listed: ListedFile[]}
): Promise<ListedFile[]> {
  const now = await listSnapshot(git, store, {
    commit: tree,
    parent: base,
    own: true,
  })

  if (now.every(file => file.change === null)) return listed

  const before = new Map(listed.map(file => [file.path, file.change]))
  const paths = new Set(now.map(file => file.path))

  for (const file of now) file.change ??= before.get(file.path) ?? null

  return byPath([
    ...now,
    ...listed.filter(
      file => file.change === 'deleted' && !paths.has(file.path)
    ),
  ])
}
