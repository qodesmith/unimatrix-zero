import type {SandboxNoticeWords} from '../use-sandbox-notice'

import {Alert, AlertDescription} from '#shadcn/ui/alert'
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
import {TriangleAlertIcon} from 'lucide-react'

export function SandboxLine({line}: {line: string | null}) {
  if (line === null) return null

  return (
    <Alert>
      <TriangleAlertIcon />
      <AlertDescription>{line}</AlertDescription>
    </Alert>
  )
}

interface SandboxNoticeProps {
  words: SandboxNoticeWords
  onClose: () => void
}

export function SandboxNotice({words, onClose}: SandboxNoticeProps) {
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Commands can reach more on this computer</DialogTitle>
          <DialogDescription>
            {words.line} {words.stillAsks}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button />}>Got it</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
