import type {ReportFor} from '../problems'
import type {ComponentProps} from 'react'

import {Button} from '#shadcn/ui/button'
import {Dialog, DialogContent, DialogTrigger} from '#shadcn/ui/dialog'

import {ReportBody} from './ReportBody'

interface ReportProblemButtonProps {
  reportFor: ReportFor
  size?: ComponentProps<typeof Button>['size']
  variant?: ComponentProps<typeof Button>['variant']
  onOpenChange?: (open: boolean) => void
}

export function ReportProblemButton({
  reportFor,
  size,
  variant,
  onOpenChange,
}: ReportProblemButtonProps) {
  return (
    <Dialog onOpenChange={open => onOpenChange?.(open)}>
      <DialogTrigger render={<Button size={size} variant={variant} />}>
        Report a problem…
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <ReportBody reportFor={reportFor} />
      </DialogContent>
    </Dialog>
  )
}
