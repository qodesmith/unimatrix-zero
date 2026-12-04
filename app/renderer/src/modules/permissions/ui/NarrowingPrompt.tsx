import type {PermissionMode} from '@uz/contract/permissions'
import type {Tree} from '@uz/contract/trees'
import type {ComponentType} from 'react'

import {Button} from '#shadcn/ui/button'
import {Checkbox} from '#shadcn/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {Label} from '#shadcn/ui/label'
import {useId, useState} from 'react'

import {MODE_NAMES} from '../modes'

interface NarrowingPromptProps {
  /** The new global mode. */
  to: PermissionMode
  /** Each has a mode of its own the new global mode doesn't cover. */
  trees: readonly Tree[]
  TreeTitle: ComponentType<{tree: Tree}>
  onSwitch: (treeIds: string[]) => void
  onClose: () => void
}

/** Mounted while it shows, so each narrowing starts with every box ticked. */
export function NarrowingPrompt({
  to,
  trees,
  TreeTitle,
  onSwitch,
  onClose,
}: NarrowingPromptProps) {
  const id = useId()
  const [ticked, setTicked] = useState(() => new Set(trees.map(t => t.id)))

  function tick(treeId: string, on: boolean) {
    setTicked(current => {
      const next = new Set(current)

      if (on) next.add(treeId)
      else next.delete(treeId)

      return next
    })
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Switch these Trees to {MODE_NAMES[to]} too?</DialogTitle>
          <DialogDescription>
            Each uses its own Permission mode, which can let the AI do things{' '}
            {MODE_NAMES[to]} wouldn’t. A Tree you switch follows the global mode
            from its next Reply.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {trees.map(tree => (
            <li key={tree.id} className="flex items-center gap-2">
              <Checkbox
                id={`${id}-${tree.id}`}
                checked={ticked.has(tree.id)}
                onCheckedChange={on => tick(tree.id, on)}
              />
              <Label htmlFor={`${id}-${tree.id}`} className="font-normal">
                <span className="truncate">
                  <TreeTitle tree={tree} />
                </span>
                {tree.permissionMode !== null && (
                  <span className="text-muted-foreground">
                    {` · ${MODE_NAMES[tree.permissionMode]}`}
                  </span>
                )}
              </Label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            Keep their own modes
          </DialogClose>
          <Button
            disabled={ticked.size === 0}
            onClick={() => {
              onSwitch(trees.flatMap(t => (ticked.has(t.id) ? [t.id] : [])))
              onClose()
            }}
          >
            Switch these
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
