import type {Selection} from '../selection'
import type {TreeSort} from '@uz/contract/layout'
import type {Collection, Tree} from '@uz/contract/trees'
import type {ReactNode} from 'react'

import {useLayout, useUpdateLayout} from '#modules/layout/main'
import {Button} from '#shadcn/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {SidebarMenu} from '#shadcn/ui/sidebar'
import {Tooltip, TooltipContent, TooltipTrigger} from '#shadcn/ui/tooltip'
import {TreeSortSchema} from '@uz/contract/layout'
import {ArrowDownUpIcon, FolderPlusIcon, PlusIcon} from 'lucide-react'
import {useEffect, useState} from 'react'

import {NO_SELECTION, clicked} from '../selection'
import {arrangeTrees} from '../tree-order'
import {useTreeDrop} from '../use-tree-drop'
import {CollectionGroup} from './CollectionGroup'
import {SelectionBar} from './SelectionBar'
import {TreeRow} from './TreeRow'

interface TreeListProps {
  trees: Tree[]
  collections: Collection[]
  hasTrees: boolean | null
  openTreeId: string | null
  renamingCollectionId: string | null
  onOpen: (treeId: string) => void
  onShowPanel: (treeId: string) => void
  onRename: (treeId: string, title: string) => void
  onMove: (treeIds: readonly string[], collectionId: string | null) => void
  onRenamingCollection: (collectionId: string | null) => void
  onRenameCollection: (collectionId: string, name: string) => void
  onDeleteCollection: (collectionId: string) => void
}

export function TreeList({
  trees,
  collections,
  hasTrees,
  openTreeId,
  renamingCollectionId,
  onOpen,
  onShowPanel,
  onRename,
  onMove,
  onRenamingCollection,
  onRenameCollection,
  onDeleteCollection,
}: TreeListProps) {
  const {treeSort: sort} = useLayout()
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [selection, setSelection] = useState<Selection>(NO_SELECTION)
  const {groups, loose} = arrangeTrees(trees, collections, sort)
  const selected = trees.filter(tree => selection.ids.includes(tree.id))
  const anySelected = selected.length > 0

  const visible = [
    ...groups.flatMap(group =>
      collapsed.has(group.collection.id) ? [] : group.trees
    ),
    ...loose,
  ].map(tree => tree.id)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setSelection(NO_SELECTION)
    }

    if (anySelected) globalThis.addEventListener('keydown', onKeyDown)

    return () => globalThis.removeEventListener('keydown', onKeyDown)
  }, [anySelected])

  function move(treeIds: readonly string[], collectionId: string | null) {
    const moving = trees.filter(
      tree => treeIds.includes(tree.id) && tree.collectionId !== collectionId
    )

    setSelection(NO_SELECTION)

    if (moving.length > 0) {
      onMove(
        moving.map(tree => tree.id),
        collectionId
      )
    }
  }

  const dropTarget = useTreeDrop(move)

  if (hasTrees === false && collections.length === 0) {
    return (
      <div className="px-4 py-1 text-xs text-muted-foreground">
        <p className="font-medium">Start a new Tree</p>
        <p>One conversation that can branch in any direction.</p>
      </div>
    )
  }

  function row(tree: Tree) {
    const isSelected = selection.ids.includes(tree.id)

    return (
      <TreeRow
        key={tree.id}
        tree={tree}
        collections={groups.map(group => group.collection)}
        sort={sort}
        isOpen={tree.id === openTreeId}
        selected={isSelected}
        renaming={tree.id === renamingId}
        dragged={() => (isSelected ? selection.ids : [tree.id])}
        onClick={event => {
          const next = clicked(
            selection,
            {
              treeId: tree.id,
              toggle: event.metaKey || event.ctrlKey,
              range: event.shiftKey,
            },
            {visible, openTreeId}
          )

          setSelection(next.selection)

          if (next.open !== null) onOpen(next.open)
        }}
        onShowPanel={() => onShowPanel(tree.id)}
        onStartRename={() => setRenamingId(tree.id)}
        onRenamed={title => {
          setRenamingId(null)

          if (title !== null) onRename(tree.id, title)
        }}
        onMove={collectionId => move([tree.id], collectionId)}
      />
    )
  }

  return (
    <div className="flex min-h-full flex-col">
      {groups.length > 0 && (
        <SidebarMenu className="px-2 pb-1">
          {groups.map(({collection, trees: inside}) => (
            <CollectionGroup
              key={collection.id}
              collection={collection}
              treeCount={inside.length}
              collapsed={collapsed.has(collection.id)}
              renaming={collection.id === renamingCollectionId}
              dropTarget={dropTarget(collection.id)}
              onToggle={() => setCollapsed(toggled(collapsed, collection.id))}
              onStartRename={() => onRenamingCollection(collection.id)}
              onRenamed={name => {
                onRenamingCollection(null)

                if (name !== null) onRenameCollection(collection.id, name)
              }}
              onDelete={() => onDeleteCollection(collection.id)}
            >
              {inside.map(row)}
            </CollectionGroup>
          ))}
        </SidebarMenu>
      )}
      <SidebarMenu
        aria-label="Trees not in a Collection"
        {...dropTarget(null)}
        className="min-h-8 flex-1 rounded-md px-2 pb-2 data-drop-target:bg-sidebar-accent/60"
      >
        {loose.map(row)}
      </SidebarMenu>
      {anySelected && (
        <SelectionBar
          selected={selected}
          collections={groups.map(group => group.collection)}
          onMove={collectionId =>
            move(
              selected.map(tree => tree.id),
              collectionId
            )
          }
          onClear={() => setSelection(NO_SELECTION)}
        />
      )}
    </div>
  )
}

function toggled(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set)

  if (!next.delete(id)) next.add(id)

  return next
}

function HeaderButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" onClick={onClick} />}
      >
        {children}
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

export function NewTreeButton({onCreate}: {onCreate: () => void}) {
  return (
    <HeaderButton label="New Tree" onClick={onCreate}>
      <PlusIcon />
    </HeaderButton>
  )
}

export function NewCollectionButton({onCreate}: {onCreate: () => void}) {
  return (
    <HeaderButton label="New Collection" onClick={onCreate}>
      <FolderPlusIcon />
    </HeaderButton>
  )
}

const SORT_LABELS: Record<TreeSort, string> = {
  'last-active': 'Last active',
  created: 'Date created',
  name: 'Name',
}

export function TreeSortMenu() {
  const {treeSort} = useLayout()
  const updateLayout = useUpdateLayout()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-xs" />}
        aria-label="Sort Trees"
      >
        <ArrowDownUpIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Sort by</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={treeSort}
            onValueChange={value => {
              const sort = TreeSortSchema.safeParse(value).data

              if (sort && sort !== treeSort) void updateLayout({treeSort: sort})
            }}
          >
            {TreeSortSchema.options.map(sort => (
              <DropdownMenuRadioItem key={sort} value={sort}>
                {SORT_LABELS[sort]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
