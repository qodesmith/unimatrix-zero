import type {ExportTarget, TreeFormat} from '../use-export'
import type {ExportFormat} from '@uz/contract/commands'

import {Refusal} from '#modules/bridge/main'
import {useCopy} from '#modules/clipboard/main'
import {Button} from '#shadcn/ui/button'
import {Checkbox} from '#shadcn/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#shadcn/ui/dialog'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from '#shadcn/ui/field'
import {Label} from '#shadcn/ui/label'
import {RadioGroup, RadioGroupItem} from '#shadcn/ui/radio-group'
import {useId, useState} from 'react'

import {useExportPreview, useExportSave} from '../use-export'

const TREE_FORMATS = [
  {
    format: 'outline',
    title: 'One outline file',
    description: 'The whole Tree in one file, its Branches as nested headings.',
  },
  {
    format: 'per-thread',
    title: 'One file per Thread',
    description:
      'A folder named after the Tree, with a full file for each Thread.',
  },
] as const satisfies readonly {
  format: TreeFormat
  title: string
  description: string
}[]

const PREVIEW_CHARACTERS = 50_000

function previewOf(markdown: string) {
  if (markdown.length <= PREVIEW_CHARACTERS) return markdown

  const line = markdown.lastIndexOf('\n', PREVIEW_CHARACTERS)

  return markdown.slice(0, line > 0 ? line : PREVIEW_CHARACTERS)
}

interface ExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  treeId: string
  target: ExportTarget
}

export function ExportDialog({open, onOpenChange, ...form}: ExportDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {form.target.kind === 'thread'
              ? 'Export Thread'
              : `Export “${form.target.treeName}”`}
          </DialogTitle>
          <DialogDescription>
            {form.target.kind === 'thread'
              ? 'From the first Prompt to this Reply, as Markdown you can read anywhere.'
              : 'Every Thread of this Tree, as Markdown you can read anywhere.'}{' '}
            An Export can’t be restored into the app.
          </DialogDescription>
        </DialogHeader>
        <ExportForm {...form} onSaved={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function ExportForm({
  treeId,
  target,
  onSaved,
}: Pick<ExportDialogProps, 'treeId' | 'target'> & {onSaved: () => void}) {
  const systemPromptId = useId()
  const [treeFormat, setTreeFormat] = useState<TreeFormat>('outline')
  const [includeSystemPrompt, setIncludeSystemPrompt] = useState(false)

  const format: ExportFormat =
    target.kind === 'thread'
      ? {kind: 'thread', replyId: target.replyId}
      : {kind: treeFormat}

  const request = {treeId, format, includeSystemPrompt}
  const preview = useExportPreview(request)
  const save = useExportSave()
  const oneFile = format.kind !== 'per-thread'

  return (
    <div className="flex min-h-0 flex-col gap-4">
      {target.kind === 'tree' && (
        <TreeFormats value={treeFormat} onChange={setTreeFormat} />
      )}
      <div className="flex items-center gap-2">
        <Checkbox
          id={systemPromptId}
          checked={includeSystemPrompt}
          onCheckedChange={setIncludeSystemPrompt}
        />
        <Label htmlFor={systemPromptId} className="font-normal">
          Include System prompt
        </Label>
      </div>
      <Preview preview={preview} />
      <Refusal error={save.error?.message ?? null} />
      <DialogFooter>
        {oneFile && (
          <CopyButton text={preview.data?.files[0]?.markdown ?? null} />
        )}
        <Button
          disabled={!preview.isSuccess || save.isPending}
          onClick={() => {
            save.mutate(request, {
              onSuccess: saved => {
                if (saved) onSaved()
              },
            })
          }}
        >
          {oneFile ? 'Save…' : 'Save to folder…'}
        </Button>
      </DialogFooter>
    </div>
  )
}

function TreeFormats({
  value,
  onChange,
}: {
  value: TreeFormat
  onChange: (format: TreeFormat) => void
}) {
  const id = useId()

  return (
    <RadioGroup
      aria-label="Export as"
      value={value}
      onValueChange={(next: TreeFormat) => onChange(next)}
    >
      {TREE_FORMATS.map(({format, title, description}) => (
        <FieldLabel key={format} htmlFor={`${id}-${format}`}>
          <Field orientation="horizontal">
            <RadioGroupItem value={format} id={`${id}-${format}`} />
            <FieldContent>
              <FieldTitle>{title}</FieldTitle>
              <FieldDescription>{description}</FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  )
}

function Preview({preview}: {preview: ReturnType<typeof useExportPreview>}) {
  if (preview.isError) return <Refusal error={preview.error.message} />

  if (!preview.data) {
    return (
      <p className="text-sm text-muted-foreground">Building the preview…</p>
    )
  }

  const {folder, files} = preview.data
  const [first] = files
  const shown = previewOf(first.markdown)

  return (
    <section aria-label="Preview" className="flex min-h-0 flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {folder === null
          ? first.name
          : `${files.length} files in a folder named “${folder}”. The first: ${first.name}`}
      </p>
      <pre className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
        {shown}
      </pre>
      {shown.length < first.markdown.length && (
        <p className="text-sm text-muted-foreground">
          {folder === null
            ? 'This shows only the start of a long file. Copy and Save include all of it.'
            : 'This shows only the start of a long file. Save to folder includes all of it.'}
        </p>
      )}
    </section>
  )
}

function CopyButton({text}: {text: string | null}) {
  const {copied, copy} = useCopy()

  return (
    <Button
      variant="outline"
      disabled={text === null}
      onClick={() => {
        if (text !== null) copy(text)
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}
