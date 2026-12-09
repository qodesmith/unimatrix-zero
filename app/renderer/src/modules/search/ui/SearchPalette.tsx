import type {Opening, PaletteRow} from '../palette-rows'
import type {SearchFilters, SearchHit, SearchSort} from '@uz/contract/search'
import type {Collection, Tree} from '@uz/contract/trees'
import type {KeyboardEvent} from 'react'

import {Alert, AlertDescription} from '#shadcn/ui/alert'
import {Button} from '#shadcn/ui/button'
import {Dialog, DialogContent, DialogTitle} from '#shadcn/ui/dialog'
import {Input} from '#shadcn/ui/input'
import {Kbd} from '#shadcn/ui/kbd'
import {NO_SEARCH_FILTERS, parseQuery} from '@uz/contract/search'
import {SearchIcon} from 'lucide-react'
import {useId, useState} from 'react'

import {expandable, openingOf, paletteRows, rowId} from '../palette-rows'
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[12vh] flex max-h-[72vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <DialogTitle className="sr-only">Search all Trees</DialogTitle>
        <PaletteBody {...body} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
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
  const [selected, setSelected] = useState(0)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const listId = useId()

  const {hits, pending, error} = useSearch(typed, filters, sort)
  const treeById = new Map(trees.map(tree => [tree.id, tree]))
  const collectionById = new Map(collections.map(one => [one.id, one]))

  const rows = paletteRows(
    hits?.filter(hit => treeById.has(hit.treeId)) ?? null,
    recentTrees(trees, recentIds),
    expanded
  )

  const at = Math.min(selected, Math.max(rows.length - 1, 0))
  const current = rows[at]
  const query = parseQuery(typed)

  function openRow(row: PaletteRow | undefined) {
    if (!row) return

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

  function collapseTo(hit: SearchHit) {
    setExpandedFor(hit, false)
    setSelected(rows.findIndex(row => row.kind === 'hit' && row.hit === hit))
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const hit = hitOf(current)

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        setSelected(Math.min(at + 1, rows.length - 1))
        break
      case 'ArrowUp':
        event.preventDefault()
        setSelected(Math.max(at - 1, 0))
        break
      case 'ArrowRight':
        if (current?.kind === 'hit' && hit && expandable(hit)) {
          event.preventDefault()
          setExpandedFor(hit, true)
        }

        break
      case 'ArrowLeft':
        if (hit && (current?.kind === 'match' || expanded.has(hit.treeId))) {
          event.preventDefault()
          collapseTo(hit)
        }

        break
      case 'Enter':
        event.preventDefault()
        openRow(current)
        break
      default:
    }
  }

  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_SEARCH_FILTERS)

  return (
    <>
      <div className="flex items-center gap-2 border-b px-4">
        <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
        <Input
          autoFocus
          role="combobox"
          aria-label="Search all Trees"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={current ? rowId(current) : undefined}
          value={typed}
          placeholder="Search Trees"
          onChange={event => {
            setTyped(event.target.value)
            setSelected(0)
          }}
          onKeyDown={onKeyDown}
          className="h-12 flex-1 rounded-none border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
      </div>
      <PaletteFilters
        filters={filters}
        sort={sort}
        collections={collections}
        onFilters={changes => {
          setFilters(was => ({...was, ...changes}))
          setSelected(0)
        }}
        onSort={setSort}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {hits === null && (
          <p className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
            Recent
          </p>
        )}
        {error !== null && (
          <Alert variant="destructive" className="m-2 w-auto">
            <AlertDescription>{error}</AlertDescription>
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
        <div id={listId} role="listbox" aria-label="Trees">
          {rows.map((row, index) => {
            const tree = treeById.get(treeIdOf(row))

            if (!tree) return null

            const hit = hitOf(row)

            return (
              <PaletteRowView
                key={rowId(row)}
                id={rowId(row)}
                row={row}
                selected={index === at}
                tree={tree}
                collection={
                  tree.collectionId === null
                    ? undefined
                    : collectionById.get(tree.collectionId)
                }
                query={query}
                sort={sort}
                expanded={hit !== null && expanded.has(hit.treeId)}
                onSelect={() => setSelected(index)}
                onOpen={() => openRow(row)}
                onToggle={one => setExpandedFor(one, !expanded.has(one.treeId))}
              />
            )
          })}
        </div>
      </div>
      <div className="flex gap-3 border-t px-4 py-2 text-xs text-muted-foreground">
        <span>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
        </span>
        <span>
          <Kbd>→</Kbd> all matches in a Tree
        </span>
        <span>
          <Kbd>Enter</Kbd> open at that Turn
        </span>
        <span className="ml-auto">
          <Kbd>Esc</Kbd> close
        </span>
      </div>
    </>
  )
}
