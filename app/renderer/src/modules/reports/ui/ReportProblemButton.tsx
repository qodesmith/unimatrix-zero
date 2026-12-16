import type {ReportFor} from '../problems'
import type {ComponentProps} from 'react'

import {Button} from '#shadcn/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#shadcn/ui/dialog'

import {ReportBody} from './ReportBody'

interface ReportProblemButtonProps {
  /** Where it opens from, which picks the problem the dialog starts on. */
  reportFor: ReportFor
  size?: ComponentProps<typeof Button>['size']
  variant?: ComponentProps<typeof Button>['variant']
}

/** "Report a problem…" and its dialog, which is read afresh each time. */
export function ReportProblemButton({
  reportFor,
  size,
  variant,
}: ReportProblemButtonProps) {
  return (
    <Dialog>
      <DialogTrigger render={<Button size={size} variant={variant} />}>
        Report a problem…
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Report a problem</DialogTitle>
          <DialogDescription>
            Nothing is sent until you press Send.
          </DialogDescription>
        </DialogHeader>
        <ReportBody reportFor={reportFor} />
      </DialogContent>
    </Dialog>
  )
}
