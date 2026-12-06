import type {Pair, ServerFields} from '../server-form'
import type {McpServerDraft} from '@uz/contract/mcp-servers'

import {Refusal} from '#modules/bridge/main'
import {useProviderCapabilities} from '#modules/connections/main'
import {Choice} from '#modules/settings/main'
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
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '#shadcn/ui/field'
import {Input} from '#shadcn/ui/input'
import {Textarea} from '#shadcn/ui/textarea'
import {
  MCP_SERVER_NAME_MAX_LENGTH,
  McpServerUrlSchema,
} from '@uz/contract/mcp-servers'
import {useId, useState} from 'react'

import {draftOf, fieldsOf} from '../server-form'
import {sseNote} from '../words'

interface ServerFormDialogProps {
  open: boolean
  /** The entry being edited; a new entry has none. */
  initial?: McpServerDraft
  /** What a new entry's form starts with. */
  draft?: McpServerDraft
  running: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (draft: McpServerDraft) => void
}

export function ServerFormDialog({
  open,
  onCancel,
  ...form
}: ServerFormDialogProps) {
  const editing = form.initial !== undefined

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next) onCancel()
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <DialogHeader>
          <DialogTitle>
            {editing ? 'Edit MCP server' : 'Add MCP server'}
          </DialogTitle>
          <DialogDescription>
            An MCP server gives the AI extra tools, such as reading a calendar.
            The service you use it with tells you what to enter here.
          </DialogDescription>
        </DialogHeader>
        <ServerForm {...form} />
      </DialogContent>
    </Dialog>
  )
}

function kinds(sseText: string | null) {
  return [
    {
      value: 'stdio',
      label: 'A program on this computer',
      description: 'Unimatrix Zero starts it when the AI needs it.',
    },
    {
      value: 'http',
      label: 'A web address',
      description: 'A service the AI reaches over the internet.',
    },
    {
      value: 'sse',
      label: 'A web address of the older SSE kind',
      description: sseText ?? 'Some older services still work this way.',
    },
  ] as const
}

function ServerForm({
  initial,
  draft: started,
  running,
  error,
  onSubmit,
}: Omit<ServerFormDialogProps, 'open' | 'onCancel'>) {
  const nameId = useId()
  const [fields, setFields] = useState(() => fieldsOf(initial ?? started))
  const draft = draftOf(fields)
  const sseText = sseNote(useProviderCapabilities())

  function change(changes: Partial<ServerFields>) {
    setFields(current => ({...current, ...changes}))
  }

  return (
    <form
      className="flex min-h-0 flex-col gap-6"
      onSubmit={event => {
        event.preventDefault()

        if (draft) onSubmit(draft)
      }}
    >
      {/* Only the fields scroll, so Add stays in view in a short window. */}
      <div className="-mx-6 flex min-h-0 flex-col gap-6 overflow-y-auto px-6">
        <Field>
          <FieldLabel htmlFor={nameId}>Name</FieldLabel>
          <Input
            id={nameId}
            autoFocus
            maxLength={MCP_SERVER_NAME_MAX_LENGTH}
            value={fields.name}
            onChange={event => change({name: event.target.value})}
          />
        </Field>
        <Choice
          legend="What it is"
          value={fields.kind}
          options={kinds(sseText)}
          onChange={kind => change({kind})}
        />
        {fields.kind === 'stdio' ? (
          <ProgramFields fields={fields} onChange={change} />
        ) : (
          <AddressFields fields={fields} onChange={change} />
        )}
        <Refusal error={error} />
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={running || draft === null}>
          {running ? 'Saving…' : initial ? 'Save' : 'Add'}
        </Button>
      </DialogFooter>
    </form>
  )
}

interface KindFieldsProps {
  fields: ServerFields
  onChange: (changes: Partial<ServerFields>) => void
}

function ProgramFields({fields, onChange}: KindFieldsProps) {
  const commandId = useId()
  const argsId = useId()

  return (
    <>
      <Field>
        <FieldLabel htmlFor={commandId}>Program</FieldLabel>
        <Input
          id={commandId}
          className="font-mono"
          value={fields.command}
          onChange={event => onChange({command: event.target.value})}
        />
        <FieldDescription>The program to run, such as npx.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={argsId}>Arguments</FieldLabel>
        <Textarea
          id={argsId}
          className="font-mono"
          value={fields.args}
          onChange={event => onChange({args: event.target.value})}
        />
        <FieldDescription>
          What the program is given when it starts, one on each line.
        </FieldDescription>
      </Field>
      <Pairs
        legend="Environment variables"
        description="Names and values the program reads, such as an API key."
        item="variable"
        pairs={fields.env}
        onChange={env => onChange({env})}
      />
    </>
  )
}

function AddressFields({fields, onChange}: KindFieldsProps) {
  const urlId = useId()
  const url = fields.url.trim()
  const badUrl = url !== '' && !McpServerUrlSchema.safeParse(url).success

  return (
    <>
      <Field>
        <FieldLabel htmlFor={urlId}>Address</FieldLabel>
        <Input
          id={urlId}
          type="url"
          className="font-mono"
          placeholder="https://"
          value={fields.url}
          onChange={event => onChange({url: event.target.value})}
        />
        {badUrl && (
          <FieldDescription role="status" className="text-destructive">
            The address starts with https:// or http://.
          </FieldDescription>
        )}
      </Field>
      <Pairs
        legend="Headers"
        description="Sent with each request, such as an API key."
        item="header"
        pairs={fields.headers}
        onChange={headers => onChange({headers})}
      />
    </>
  )
}

interface PairsProps {
  legend: string
  description: string
  item: string
  pairs: Pair[]
  onChange: (pairs: Pair[]) => void
}

function Pairs({legend, description, item, pairs, onChange}: PairsProps) {
  const descriptionId = useId()

  function edit(index: number, changes: Partial<Pair>) {
    onChange(
      pairs.map((pair, at) => (at === index ? {...pair, ...changes} : pair))
    )
  }

  return (
    <FieldSet className="gap-2" aria-describedby={descriptionId}>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <FieldDescription id={descriptionId}>{description}</FieldDescription>
      {pairs.map((pair, index) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- the rows have no id; one leaves only through its Remove button
          key={index}
          role="group"
          aria-label={`${legend} ${index + 1}`}
          className="flex gap-2"
        >
          <Input
            aria-label="Name"
            placeholder="Name"
            className="font-mono"
            value={pair.name}
            onChange={event => edit(index, {name: event.target.value})}
          />
          <Input
            aria-label="Value"
            placeholder="Value"
            className="font-mono"
            value={pair.value}
            onChange={event => edit(index, {value: event.target.value})}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange(pairs.filter((_, at) => at !== index))}
          >
            Remove
          </Button>
        </div>
      ))}
      {pairs.some(pair => pair.name.trim() === '' && pair.value !== '') && (
        <p role="status" className="text-sm text-destructive">
          Each value needs a name.
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange([...pairs, {name: '', value: ''}])}
      >
        Add {item}
      </Button>
    </FieldSet>
  )
}
