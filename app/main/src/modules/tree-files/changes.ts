import type {Git} from './git'
import type {ChangedFile} from '@uz/contract/turns'

import {sizesOf} from './large-files'
import {EMPTY_TREE, treesOf} from './store'

export interface SnapshotPair {
  turnId: string
  from: string | null
  to: string
}

/** A `T` is a file that became a link, or the reverse. */
function changeOf(status: string | undefined): ChangedFile['change'] | null {
  if (status === 'A') return 'created'

  if (status === 'M' || status === 'T') return 'edited'

  return status === 'D' ? 'deleted' : null
}

interface RawChange {
  path: string
  change: ChangedFile['change']
  blob: string
}

/**
 * In `diff-tree --stdin -z` output, the next pair's name line shares a field
 * with its first file's record.
 */
function parseDiffs(output: string): RawChange[][] {
  const perPair: RawChange[][] = []
  const fields = output.split('\0')

  for (let at = 0; at < fields.length; at += 2) {
    const lines = (fields[at] ?? '').split('\n')
    const record = lines.pop() ?? ''

    for (const _pair of lines) perPair.push([])

    const [, , blobBefore, blob, status] = record.split(' ')
    const change = changeOf(status)
    const filePath = fields[at + 1]

    if (blob && change && filePath && blob !== blobBefore) {
      perPair.at(-1)?.push({path: filePath, change, blob})
    }
  }

  return perPair
}

export async function changedFiles(
  git: Git,
  store: string,
  pairs: SnapshotPair[]
): Promise<Map<string, ChangedFile[]>> {
  if (pairs.length === 0) return new Map()

  const commits = [
    ...new Set(pairs.flatMap(({from, to}) => (from ? [from, to] : [to]))),
  ]

  const trees = await treesOf(git, store, commits)

  const diffs = parseDiffs(
    await git(
      {store},
      ['diff-tree', '-r', '--no-renames', '--raw', '-z', '--stdin'],
      pairs
        .map(({from, to}) => {
          const before = from ? trees.get(from) : EMPTY_TREE

          return `${before} ${trees.get(to)}\n`
        })
        .join('')
    )
  )

  const sizes = await sizesOf(git, store, [
    ...new Set(
      diffs.flatMap(diff =>
        diff.flatMap(({change, blob}) => (change === 'deleted' ? [] : [blob]))
      )
    ),
  ])

  return new Map(
    pairs.flatMap(({turnId}, at) => {
      const files = (diffs[at] ?? []).map(({path: filePath, change, blob}) => ({
        path: filePath,
        change,
        size: change === 'deleted' ? null : (sizes.get(blob) ?? null),
      }))

      return files.length > 0 ? [[turnId, files] as const] : []
    })
  )
}
