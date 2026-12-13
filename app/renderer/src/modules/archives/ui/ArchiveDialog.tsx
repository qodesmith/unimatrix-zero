import type {ArchiveOf} from '../use-archive'
import type {ArchiveContents, ArchivePart} from '@uz/contract/archives'

import {Refusal} from '#modules/bridge/main'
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
import {ARCHIVE_PARTS, archiveFits, spaceNeededFor} from '@uz/contract/archives'
import {formatSize} from '@uz/contract/sizes'

import {archiveLine} from '../archive-words'
import {targetOf, useArchiveContents, useArchiveSave} from '../use-archive'

const PART_LABELS: Record<ArchivePart, string> = {
  turns: 'Turns and System prompts',
  attachments: 'Attachments',
  treeFiles: 'The Tree’s files, every version',
  providerSessions: 'Provider sessions, so Threads continue exactly',
  appData: 'Settings, System prompt library and Themes',
}

const EVERY_TREES_FILES = 'Each Tree’s files, every version'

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

  if (contents.isError) return <Refusal error={contents.error.message} />

  if (contents.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <Spinner aria-hidden />
        Adding up what the Archive holds…
      </p>
    )
  }

  const {name, needed, free} = contents.data
  const fits = archiveFits(needed, free)

  return (
    <>
      <DialogDescription>
        {archiveLine(of, contents.data.trees)}
      </DialogDescription>
      <Parts of={of} contents={contents.data} />
      {!fits && (
        <Alert variant="destructive">
          <AlertDescription>
            {`Not enough space: this needs ${formatSize(spaceNeededFor(needed))} free (the Archive plus 1 GiB to spare), and only ${formatSize(free)} is free. Save it to another drive, or free up space.`}
          </AlertDescription>
        </Alert>
      )}
      <Refusal error={save.error?.message ?? null} />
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

function saveLabel(saving: boolean, fits: boolean) {
  if (saving) return 'Saving…'

  return fits ? 'Save Archive…' : 'Save to another drive…'
}

function Parts({of, contents}: {of: ArchiveOf; contents: ArchiveContents}) {
  const labels =
    of.kind === 'tree'
      ? PART_LABELS
      : {...PART_LABELS, treeFiles: EVERY_TREES_FILES}

  return (
    <Table>
      <TableBody>
        {ARCHIVE_PARTS.map(part => {
          const bytes = contents.parts[part]

          if (bytes === null) return null

          return (
            <TableRow key={part}>
              <TableCell className="text-muted-foreground">
                {labels[part]}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {bytes === 0 ? 'none' : formatSize(bytes)}
              </TableCell>
            </TableRow>
          )
        })}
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
