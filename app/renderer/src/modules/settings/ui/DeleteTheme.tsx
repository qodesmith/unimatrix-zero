import {Refusal, bridge} from '#modules/bridge/main'
import {useDialogCommand} from '#modules/dialog-command/main'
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
import {Button} from '#shadcn/ui/button'

interface DialogProps {
  name: string
  chosen: boolean
  open: boolean
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}

function DeleteThemeDialog({
  name,
  chosen,
  open,
  running,
  error,
  onCancel,
  onConfirm,
}: DialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete theme?</AlertDialogTitle>
          <AlertDialogDescription>
            “{name}” leaves the list. Export it first to keep a copy.
            {chosen && <> The app goes back to Hearth.</>}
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

interface DeleteThemeProps {
  id: string
  name: string
  chosen: boolean
}

export function DeleteTheme({id, name, chosen}: DeleteThemeProps) {
  const deletion = useDialogCommand()

  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Delete ${name}`}
        onClick={deletion.ask}
      >
        Delete
      </Button>
      <DeleteThemeDialog
        name={name}
        chosen={chosen}
        open={deletion.open}
        running={deletion.running}
        error={deletion.error}
        onCancel={deletion.cancel}
        onConfirm={() =>
          deletion.confirm(async () =>
            bridge().send({type: 'theme.delete', id})
          )
        }
      />
    </>
  )
}
