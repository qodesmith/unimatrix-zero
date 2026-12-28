import type {ComponentProps} from 'react'

import {useAnyReplyStreaming} from '#modules/turns/main'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '#shadcn/ui/alert-dialog'
import {Button} from '#shadcn/ui/button'

import {useUpdate} from '../use-updates'

const LABEL = 'Restart to update'

export function RestartButton({
  size,
}: Pick<ComponentProps<typeof Button>, 'size'>) {
  const {restart} = useUpdate()

  if (!useAnyReplyStreaming()) {
    return (
      <Button size={size} onClick={restart}>
        {LABEL}
      </Button>
    )
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button size={size} />}>
        {LABEL}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restart while a Reply is running?</AlertDialogTitle>
          <AlertDialogDescription>
            Restarting cuts it off. You keep the text so far, but the AI won’t
            remember writing it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Not now</AlertDialogCancel>
          <AlertDialogAction onClick={restart}>Restart</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
