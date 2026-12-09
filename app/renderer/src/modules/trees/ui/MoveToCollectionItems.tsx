import type {Collection} from '@uz/contract/trees'

import {DropdownMenuItem, DropdownMenuSeparator} from '#shadcn/ui/dropdown-menu'
import {FolderIcon} from 'lucide-react'

interface MoveToCollectionItemsProps {
  collections: readonly Collection[]
  /** Where the Trees already are, if they share one place. */
  current: string | null | undefined
  onMove: (collectionId: string | null) => void
}

export function MoveToCollectionItems({
  collections,
  current,
  onMove,
}: MoveToCollectionItemsProps) {
  if (collections.length === 0) {
    return <DropdownMenuItem disabled>No Collections yet</DropdownMenuItem>
  }

  return (
    <>
      {collections.map(collection => (
        <DropdownMenuItem
          key={collection.id}
          disabled={collection.id === current}
          onClick={() => onMove(collection.id)}
        >
          <FolderIcon />
          {collection.name}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={current === null}
        onClick={() => onMove(null)}
      >
        Not in a Collection
      </DropdownMenuItem>
    </>
  )
}
