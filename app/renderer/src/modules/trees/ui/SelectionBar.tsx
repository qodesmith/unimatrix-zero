import type {Collection, Tree} from '@uz/contract/trees'

import {Button} from '#shadcn/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '#shadcn/ui/dropdown-menu'
import {XIcon} from 'lucide-react'

import {useTreeDelete} from '../tree-delete/use-tree-delete'
import {DeleteTreeDialog} from './DeleteTreeDialog'
import {MoveToCollectionItems} from './MoveToCollectionItems'

interface SelectionBarProps {
  selected: readonly Tree[]
  collections: readonly Collection[]
  onMove: (collectionId: string | null) => void
  onClear: () => void
}

function sharedCollection(trees: readonly Tree[]) {
  const places = new Set(trees.map(tree => tree.collectionId))

  return places.size === 1 ? [...places][0] : undefined
}

export function SelectionBar({
  selected,
  collections,
  onMove,
  onClear,
}: SelectionBarProps) {
  const {ask, dialog} = useTreeDelete(selected.map(tree => tree.id))

  return (
    <div
      role="toolbar"
      aria-label="Selected Trees"
      onKeyDown={event => {
        const inside =
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)

        if (event.key === 'Escape' && inside) onClear()
      }}
      className="sticky bottom-0 flex items-center gap-1 border-t border-sidebar-border bg-sidebar px-2 py-1.5 text-xs"
    >
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Clear the selection"
        onClick={onClear}
      >
        <XIcon />
      </Button>
      <span className="flex-1 text-muted-foreground">
        {selected.length} selected
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="xs" />}>
          Move to…
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <MoveToCollectionItems
            collections={collections}
            current={sharedCollection(selected)}
            onMove={onMove}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="xs"
        className="text-destructive"
        onClick={ask}
      >
        Delete…
      </Button>
      <DeleteTreeDialog
        {...dialog}
        count={selected.length}
        linkedFolder={selected.some(tree => tree.linkedFolder !== null)}
      />
    </div>
  )
}
