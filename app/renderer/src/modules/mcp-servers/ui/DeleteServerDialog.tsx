import {Refusal} from '#modules/bridge/main'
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

interface DeleteServerDialogProps {
  name: string
  open: boolean
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteServerDialog({
  name,
  open,
  running,
  error,
  onCancel,
  onConfirm,
}: DeleteServerDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete MCP server?</AlertDialogTitle>
          <AlertDialogDescription>
            “{name}” leaves the library, and every Tree that uses it turns it
            off from its next Reply.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Refusal error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={running}
            onClick={onConfirm}
          >
            {running ? 'Deleting…' : 'Delete'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
