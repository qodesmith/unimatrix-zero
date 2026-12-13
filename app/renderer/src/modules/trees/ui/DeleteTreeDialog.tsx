import {FreedSpace} from '#modules/storage/main'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#shadcn/ui/alert-dialog'

import {deleteTreeWords} from './delete-tree-words'

interface DeleteTreeDialogProps {
  open: boolean
  treeIds: readonly string[]
  count?: number
  /** Whether any of the Trees works in a Linked folder. */
  linkedFolder?: boolean
  deleting?: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteTreeDialog({
  open,
  treeIds,
  count = 1,
  linkedFolder = false,
  deleting = false,
  error = null,
  onCancel,
  onConfirm,
}: DeleteTreeDialogProps) {
  const {title, description} = deleteTreeWords(count, linkedFolder)

  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
          <FreedSpace target={{kind: 'trees', treeIds: [...treeIds]}} />
        </AlertDialogHeader>
        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? 'Deleting…' : 'Delete'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
