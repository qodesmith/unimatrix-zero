import type {WorkInFolderState} from '../work-in-folder/machine'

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

const NOT_EMPTY =
  'This Tree already has files, and that folder isn’t empty. The Tree’s files can move only into an empty folder, and two sets of files are never mixed.'

/** Null while nothing is refused. */
function refusalOf(state: WorkInFolderState) {
  switch (state.status) {
    case 'idle':
    case 'linking':
      return null
    case 'not-empty':
      return {message: NOT_EMPTY, pickEmpty: true}
    case 'refused':
      return {message: state.error, pickEmpty: false}
    default:
      throw new Error('Unknown work in a folder state.')
  }
}

interface WorkInFolderDialogProps {
  state: WorkInFolderState
  onPickEmpty: () => void
  onDismiss: () => void
}

export function WorkInFolderDialog({
  state,
  onPickEmpty,
  onDismiss,
}: WorkInFolderDialogProps) {
  const refusal = refusalOf(state)

  return (
    <AlertDialog
      open={refusal !== null}
      onOpenChange={next => {
        if (!next) onDismiss()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Can’t work in that folder</AlertDialogTitle>
          <AlertDialogDescription>{refusal?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {refusal?.pickEmpty ? (
            <>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={onPickEmpty}>
                Pick an empty folder…
              </AlertDialogAction>
            </>
          ) : (
            <AlertDialogAction onClick={onDismiss}>OK</AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
