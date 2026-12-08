import type {DragEvent} from 'react'

import {useState} from 'react'
import {z} from 'zod'

const TREE_DRAG_TYPE = 'application/x-uz-trees'

const DraggedTreesSchema = z.array(z.uuid()).min(1)

const TOP_LEVEL = 'top-level'

export function startTreeDrag(event: DragEvent, treeIds: readonly string[]) {
  event.dataTransfer.setData(TREE_DRAG_TYPE, JSON.stringify(treeIds))
  event.dataTransfer.effectAllowed = 'move'
}

function draggedTrees(event: DragEvent) {
  try {
    return DraggedTreesSchema.safeParse(
      JSON.parse(event.dataTransfer.getData(TREE_DRAG_TYPE))
    ).data
  } catch {
    return undefined
  }
}

/**
 * Drop targets for Trees dragged from the list: a Collection, or null for the
 * top level.
 */
export function useTreeDrop(
  onDrop: (treeIds: string[], collectionId: string | null) => void
) {
  const [over, setOver] = useState<string | null>(null)

  return function dropTarget(collectionId: string | null) {
    const key = collectionId ?? TOP_LEVEL

    return {
      'data-drop-target': over === key ? '' : undefined,

      onDragOver(event: DragEvent) {
        if (!event.dataTransfer.types.includes(TREE_DRAG_TYPE)) return

        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(key)
      },

      onDragLeave(event: DragEvent) {
        const to = event.relatedTarget

        if (to instanceof Node && event.currentTarget.contains(to)) return

        setOver(current => (current === key ? null : current))
      },

      onDrop(event: DragEvent) {
        setOver(null)
        const treeIds = draggedTrees(event)

        if (!treeIds) return

        event.preventDefault()
        onDrop(treeIds, collectionId)
      },
    }
  }
}
