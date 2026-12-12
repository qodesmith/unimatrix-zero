import type {ExportChoice, ExportTarget, TreeFormat} from '../use-export'

import {Refusal} from '#modules/bridge/main'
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
import {useEffect, useId, useState} from 'react'

import {useExportPreview, useExportSave} from '../use-export'

const COPIED_MS = 1500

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
  const choice: ExportChoice = {treeId, target, treeFormat, includeSystemPrompt}
  const preview = useExportPreview(choice)
  const save = useExportSave()
  const oneFile = target.kind === 'thread' || treeFormat === 'outline'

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
            save.mutate(choice, {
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

  if (!first) return null

  return (
    <section aria-label="Preview" className="flex min-h-0 flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {folder === null
          ? first.name
          : `${files.length} files in a folder named “${folder}”. The first: ${first.name}`}
      </p>
      <pre className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
        {first.markdown}
      </pre>
    </section>
  )
}

function CopyButton({text}: {text: string | null}) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return undefined

    const timer = setTimeout(() => setCopied(false), COPIED_MS)

    return () => clearTimeout(timer)
  }, [copied])

  return (
    <Button
      variant="outline"
      disabled={text === null}
      onClick={() => {
        if (text === null) return

        void navigator.clipboard.writeText(text).then(() => setCopied(true))
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}
