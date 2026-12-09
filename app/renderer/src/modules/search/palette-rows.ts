import type {SearchHit, SearchMatch} from '@uz/contract/search'
import type {Tree} from '@uz/contract/trees'

export type PaletteRow =
  | {kind: 'recent'; tree: Tree}
  | {kind: 'hit'; hit: SearchHit}
  | {kind: 'match'; hit: SearchHit; match: SearchMatch}

/** A Tree to open, at a Turn unless `match` is null. */
export interface Opening {
  treeId: string
  match: SearchMatch | null
}

export function paletteRows(
  hits: SearchHit[] | null,
  recent: Tree[],
  expanded: ReadonlySet<string>
): PaletteRow[] {
  if (hits === null) return recent.map(tree => ({kind: 'recent', tree}))

  return hits.flatMap<PaletteRow>(hit => [
    {kind: 'hit', hit},
    ...(expanded.has(hit.treeId)
      ? hit.matches.map(match => ({kind: 'match' as const, hit, match}))
      : []),
  ])
}

export function rowId(row: PaletteRow) {
  if (row.kind === 'recent') return `recent-${row.tree.id}`

  if (row.kind === 'hit') return `hit-${row.hit.treeId}`

  return `match-${row.match.replyId ?? row.match.promptId}`
}

export function openingOf(row: PaletteRow): Opening {
  if (row.kind === 'recent') return {treeId: row.tree.id, match: null}

  if (row.kind === 'hit') return {treeId: row.hit.treeId, match: row.hit.best}

  return {treeId: row.hit.treeId, match: row.match}
}

/** True when the Tree has more matches than its row shows. */
export function expandable(hit: SearchHit) {
  return hit.matches.length > 1
}
