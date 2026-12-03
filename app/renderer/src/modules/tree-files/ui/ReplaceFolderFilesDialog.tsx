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

interface ReplaceFolderFilesDialogProps {
  open: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Before a Thread goes into a folder no Thread is in. */
export function ReplaceFolderFilesDialog({
  open,
  onCancel,
  onConfirm,
}: ReplaceFolderFilesDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Replace the folder’s files?</AlertDialogTitle>
          <AlertDialogDescription>
            This folder’s files aren’t part of any Thread. Putting this Thread
            here replaces all of them except files the app doesn’t save, such as
            node_modules, and they can’t be brought back.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            Replace the folder’s files
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
