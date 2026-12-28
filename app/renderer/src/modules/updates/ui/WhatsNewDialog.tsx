import {Button} from '#shadcn/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {releasePageOf} from '@uz/contract/updates'
import {useRef} from 'react'

import {useWhatsNew} from '../use-updates'
import {ExternalLink} from './ExternalLink'

export function WhatsNewDialog() {
  const {whatsNew, close} = useWhatsNew()
  const done = useRef<HTMLButtonElement>(null)

  if (!whatsNew) return null

  const {version, fixedReports} = whatsNew

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) close()
      }}
    >
      <DialogContent initialFocus={done}>
        <DialogHeader>
          <DialogTitle>Unimatrix Zero is now version {version}</DialogTitle>
          <DialogDescription>
            <ExternalLink href={releasePageOf(version)}>
              See what’s new
            </ExternalLink>
          </DialogDescription>
        </DialogHeader>
        {fixedReports.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {fixedReports.map(issue => (
              <li key={issue}>Your report #{issue} was fixed.</li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <DialogClose render={<Button ref={done} />}>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
