import type {SandboxNoticeWords} from '../use-sandbox-notice'
import type {ReactNode} from 'react'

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
import {useMemo, useState} from 'react'

import {SandboxNoticeContext, useTellAtReplyProbe} from '../use-sandbox-notice'

export function SandboxLine({line}: {line: string | null}) {
  if (line === null) return null

  return (
    <Alert>
      <TriangleAlertIcon />
      <AlertDescription>{line}</AlertDescription>
    </Alert>
  )
}

interface NoticeProps {
  title: string
  body: string
  onClose: () => void
}

export function Notice({title, body, onClose}: NoticeProps) {
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button />}>Got it</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Sits above the Canvas, so the notice outlives the Input that told it. */
export function SandboxNoticeProvider({children}: {children: ReactNode}) {
  const [notice, setNotice] = useState<SandboxNoticeWords | null>(null)
  const shown = useMemo(() => ({notice, show: setNotice}), [notice])

  useTellAtReplyProbe(setNotice)

  return (
    <SandboxNoticeContext value={shown}>
      {children}
      {notice && (
        <Notice
          title="Commands can reach more on this computer"
          body={`${notice.line} ${notice.stillAsks}`}
          onClose={() => setNotice(null)}
        />
      )}
    </SandboxNoticeContext>
  )
}
