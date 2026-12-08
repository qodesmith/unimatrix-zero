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

interface DeleteTreeDialogProps {
  open: boolean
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
  count = 1,
  linkedFolder = false,
  deleting = false,
  error = null,
  onCancel,
  onConfirm,
}: DeleteTreeDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {count === 1 ? 'Delete Tree?' : `Delete ${count} Trees?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {count === 1
              ? 'This Tree will be permanently deleted. This can’t be undone.'
              : `These ${count} Trees will be permanently deleted. This can’t be undone.`}
            {linkedFolder &&
              (count === 1
                ? ' The linked folder stays where it is, untouched.'
                : ' Linked folders stay where they are, untouched.')}
          </AlertDialogDescription>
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
