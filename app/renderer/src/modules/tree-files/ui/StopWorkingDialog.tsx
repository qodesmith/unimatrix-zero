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

interface StopWorkingDialogProps {
  open: boolean
  stopping: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}

export function StopWorkingDialog({
  open,
  stopping,
  error,
  onCancel,
  onConfirm,
}: StopWorkingDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Stop working in this folder?</AlertDialogTitle>
          <AlertDialogDescription>
            The folder stays exactly as it is. The Tree goes on with its own
            copy of the files, made from the files the app saved, so files the
            app doesn’t save, such as node_modules, won’t be in it. Changes you
            made in the folder since the AI’s last Reply stay only in the
            folder.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={stopping} onClick={onConfirm}>
            Stop working in this folder
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
