import type {Opening, PaletteRow} from '../palette-rows'
import type {SearchFilters, SearchHit, SearchSort} from '@uz/contract/search'
import type {Collection, Tree} from '@uz/contract/trees'
import type {KeyboardEvent} from 'react'

import {Alert, AlertDescription} from '#shadcn/ui/alert'
import {Button} from '#shadcn/ui/button'
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandList,
} from '#shadcn/ui/command'
import {Kbd} from '#shadcn/ui/kbd'
import {NO_SEARCH_FILTERS, parseQuery} from '@uz/contract/search'
import {useState} from 'react'

import {
  expandable,
  hitRows,
  openingOf,
  recentRows,
  rowId,
} from '../palette-rows'
import {recentTrees} from '../recent'
import {useSearch} from '../use-search'
import {PaletteFilters} from './PaletteFilters'
import {PaletteRowView} from './PaletteRow'

interface SearchPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trees: Tree[]
  collections: Collection[]
  /** Trees last opened from search, newest first. */
  recentIds: string[]
  onOpenResult: (opening: Opening, query: string) => void
}

export function SearchPalette({
  open,
  onOpenChange,
  ...body
}: SearchPaletteProps) {
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search all Trees"
      description="Search the titles and Turns of every Tree."
      className="top-[12vh] sm:max-w-2xl"
    >
      <PaletteBody {...body} onClose={() => onOpenChange(false)} />
    </CommandDialog>
  )
}

type PaletteBodyProps = Omit<SearchPaletteProps, 'open' | 'onOpenChange'> & {
  onClose: () => void
}

function hitOf(row: PaletteRow | undefined): SearchHit | null {
  return row && row.kind !== 'recent' ? row.hit : null
}

function treeIdOf(row: PaletteRow) {
  return row.kind === 'recent' ? row.tree.id : row.hit.treeId
}

function KeyHints() {
  return (
    <div className="flex gap-3 border-t px-4 py-2 text-xs text-muted-foreground">
      <span>
        <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
      </span>
      <span>
        <Kbd>→</Kbd> all matches in a Tree
      </span>
      <span>
        <Kbd>←</Kbd> back
      </span>
      <span>
        <Kbd>Enter</Kbd> open at that Turn
      </span>
      <span className="ml-auto">
        <Kbd>Esc</Kbd> close
      </span>
    </div>
  )
}

function PaletteBody({
  trees,
  collections,
  recentIds,
  onOpenResult,
  onClose,
}: PaletteBodyProps) {
  const [typed, setTyped] = useState('')
  const [filters, setFilters] = useState<SearchFilters>(NO_SEARCH_FILTERS)
  const [sort, setSort] = useState<SearchSort>('best')
  const [selected, setSelected] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())

  const [pickedFor, setPickedFor] = useState<string | null>(null)

  const {hits, pending, stale, answeredSearch, error} = useSearch(
    typed,
    filters,
    sort
  )

  const treeById = new Map(trees.map(tree => [tree.id, tree]))
  const collectionById = new Map(collections.map(one => [one.id, one]))

  const rows =
    hits === null
      ? recentRows(recentTrees(trees, recentIds))
      : hitRows(
          hits.filter(hit => treeById.has(hit.treeId)),
          expanded
        )

  // Cmdk picks the first row as the text changes, while the last hits still
  // show, so the first of the new ones is picked here.
  if (
    answeredSearch !== pickedFor &&
    (answeredSearch !== null || hits === null)
  ) {
    setPickedFor(answeredSearch)

    if (rows[0] && answeredSearch !== null) setSelected(rowId(rows[0]))
  }

  const current = rows.find(row => rowId(row) === selected)
  const query = parseQuery(typed)

  function openRow(row: PaletteRow) {
    onOpenResult(openingOf(row), typed.trim())
    onClose()
  }

  function setExpandedFor(hit: SearchHit, on: boolean) {
    setExpanded(was => {
      const next = new Set(was)

      if (on) next.add(hit.treeId)
      else next.delete(hit.treeId)

      return next
    })
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && stale) {
      event.preventDefault()

      return
    }

    const hit = hitOf(current)

    if (!hit) return

    if (event.key === 'ArrowRight' && current?.kind === 'hit') {
      if (!expandable(hit)) return

      event.preventDefault()
      setExpandedFor(hit, true)
    }

    if (
      event.key === 'ArrowLeft' &&
      (current?.kind === 'match' || expanded.has(hit.treeId))
    ) {
      event.preventDefault()
      setExpandedFor(hit, false)
      setSelected(rowId({kind: 'hit', hit}))
    }
  }

  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_SEARCH_FILTERS)

  return (
    <Command
      shouldFilter={false}
      value={selected}
      onValueChange={setSelected}
      onKeyDown={onKeyDown}
      className="max-h-[72vh] rounded-none! p-0"
    >
      <CommandInput
        aria-label="Search all Trees"
        placeholder="Search Trees"
        value={typed}
        onValueChange={setTyped}
      />
      <PaletteFilters
        filters={filters}
        sort={sort}
        collections={collections}
        onFilters={changes => setFilters(was => ({...was, ...changes}))}
        onSort={setSort}
      />
      <CommandList label="Trees" className="max-h-none min-h-0 flex-1">
        {error !== null && (
          <Alert variant="destructive" className="m-2 w-auto">
            <AlertDescription>
              <p>Search didn’t work: {error}</p>
              <p>Change the search to try again.</p>
            </AlertDescription>
          </Alert>
        )}
        {hits !== null && rows.length === 0 && !pending && error === null && (
          <p className="p-3 text-sm text-muted-foreground">
            No Trees match “{typed.trim()}”
            {filtered ? ' with these filters.' : '.'}
            {filtered && (
              <Button
                variant="link"
                size="sm"
                className="h-auto px-1.5"
                onClick={() => setFilters(NO_SEARCH_FILTERS)}
              >
                Clear filters
              </Button>
            )}
          </p>
        )}
        <CommandGroup heading={hits === null ? 'Recent' : undefined}>
          {rows.map(row => {
            const tree = treeById.get(treeIdOf(row))

            if (!tree) return null

            const hit = hitOf(row)

            return (
              <PaletteRowView
                key={rowId(row)}
                id={rowId(row)}
                row={row}
                tree={tree}
                collection={
                  tree.collectionId === null
                    ? undefined
                    : collectionById.get(tree.collectionId)
                }
                query={query}
                sort={sort}
                expanded={hit !== null && expanded.has(hit.treeId)}
                onOpen={() => openRow(row)}
                onToggle={one => setExpandedFor(one, !expanded.has(one.treeId))}
              />
            )
          })}
        </CommandGroup>
      </CommandList>
      <KeyHints />
    </Command>
  )
}
