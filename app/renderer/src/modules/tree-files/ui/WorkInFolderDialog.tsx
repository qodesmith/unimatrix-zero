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
  const notEmpty = state.status === 'not-empty'

  return (
    <AlertDialog
      open={notEmpty || state.status === 'refused'}
      onOpenChange={next => {
        if (!next) onDismiss()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Can’t work in that folder</AlertDialogTitle>
          <AlertDialogDescription>
            {state.status === 'refused' ? state.error : NOT_EMPTY}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {notEmpty ? (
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
