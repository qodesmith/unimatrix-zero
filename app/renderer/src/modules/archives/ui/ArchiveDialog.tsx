import type {ArchiveOf} from '../use-archive'
import type {ArchiveContents} from '@uz/contract/archives'

import {Refusal} from '#modules/bridge/main'
import {ReportProblemButton} from '#modules/reports/main'
import {Alert, AlertDescription} from '#shadcn/ui/alert'
import {Button} from '#shadcn/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {Spinner} from '#shadcn/ui/spinner'
import {Table, TableBody, TableCell, TableRow} from '#shadcn/ui/table'
import {notEnoughSpace} from '@uz/contract/archives'
import {fitsOnDisk, formatSize} from '@uz/contract/sizes'

import {
  archiveLine,
  missingAttachmentsLine,
  partRows,
  reportForRefusal,
} from '../archive-words'
import {targetOf, useArchiveContents, useArchiveSave} from '../use-archive'

interface ArchiveDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  of: ArchiveOf
}

export function ArchiveDialog({open, onOpenChange, of}: ArchiveDialogProps) {
  const save = useArchiveSave()

  function close() {
    save.reset()
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        // Closing mid-save would hide whether the Archive was written.
        if (next) onOpenChange(true)
        else if (!save.isPending) close()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {of.kind === 'tree'
              ? `Archive “${of.treeName}”`
              : 'Archive everything'}
          </DialogTitle>
        </DialogHeader>
        <ArchiveBody of={of} save={save} onSaved={close} />
      </DialogContent>
    </Dialog>
  )
}

interface ArchiveBodyProps {
  of: ArchiveOf
  save: ReturnType<typeof useArchiveSave>
  onSaved: () => void
}

function ArchiveBody({of, save, onSaved}: ArchiveBodyProps) {
  const target = targetOf(of)
  const contents = useArchiveContents(target)

  if (contents.isError) return <ArchiveRefusal error={contents.error.message} />

  if (contents.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <Spinner aria-hidden />
        Adding up what the Archive holds…
      </p>
    )
  }

  const {name, needed, free} = contents.data
  const fits = fitsOnDisk(needed, free)
  const missing = missingAttachmentsLine(contents.data.missingAttachments)

  return (
    <>
      <DialogDescription>
        {archiveLine(of, contents.data.trees)}
      </DialogDescription>
      <Parts of={of} contents={contents.data} />
      {missing !== null && <p className="text-sm">{missing}</p>}
      {!fits && (
        <Alert variant="destructive">
          <AlertDescription>
            {`Not enough space: ${notEnoughSpace(needed, free)}`}
          </AlertDescription>
        </Alert>
      )}
      <ArchiveRefusal error={save.error?.message ?? null} />
      <DialogFooter className="items-center">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {name}
        </span>
        <Button
          disabled={save.isPending}
          onClick={() => {
            save.mutate(target, {
              onSuccess: saved => {
                if (saved) onSaved()
              },
            })
          }}
        >
          {saveLabel(save.isPending, fits)}
        </Button>
      </DialogFooter>
    </>
  )
}

/** Main's words, and "Report a problem…" when they ask for a report. */
function ArchiveRefusal({error}: {error: string | null}) {
  const reportFor = error === null ? null : reportForRefusal(error)

  return (
    <>
      <Refusal error={error} />
      {reportFor !== null && (
        <div>
          <ReportProblemButton reportFor={reportFor} variant="outline" />
        </div>
      )}
    </>
  )
}

function saveLabel(saving: boolean, fits: boolean) {
  if (saving) return 'Saving…'

  return fits ? 'Save Archive…' : 'Save to another drive…'
}

function Parts({of, contents}: {of: ArchiveOf; contents: ArchiveContents}) {
  return (
    <Table>
      <TableBody>
        {partRows(of, contents.parts).map(([label, size]) => (
          <TableRow key={label}>
            <TableCell className="text-muted-foreground">{label}</TableCell>
            <TableCell className="text-right tabular-nums">{size}</TableCell>
          </TableRow>
        ))}
        <TableRow className="font-medium">
          <TableCell>About</TableCell>
          <TableCell className="text-right tabular-nums">
            {formatSize(contents.total)}
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
}
