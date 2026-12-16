import type {ReportFor} from '../problems'
import type {ReportState} from '../report/machine'
import type {ReportProblem} from '@uz/contract/commands'
import type {ReactNode} from 'react'

import {Refusal} from '#modules/bridge/main'
import {Button} from '#shadcn/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#shadcn/ui/collapsible'
import {DialogClose, DialogFooter} from '#shadcn/ui/dialog'
import {Field, FieldDescription, FieldLabel} from '#shadcn/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#shadcn/ui/select'
import {Spinner} from '#shadcn/ui/spinner'
import {Textarea} from '#shadcn/ui/textarea'
import {DESCRIPTION_MAX_LENGTH} from '@uz/contract/reports'
import {ChevronRightIcon} from 'lucide-react'
import {useId, useState} from 'react'

import {notSentOf, problemLabel} from '../problems'
import {useReport} from '../report/use-report'

const SOMETHING_ELSE = 'Something else'

const INCLUDED = [
  'The app’s version, Electron’s version and your system',
  'Which AI it was, and its program’s version',
  'Which part of the app you were using',
  'The kind of error, and where in the app’s own code it happened',
  'What you write here',
]

type Report = ReturnType<typeof useReport>

export function ReportBody({reportFor}: {reportFor: ReportFor}) {
  const report = useReport(reportFor)
  const {state, problems} = report

  if (problems.isError) return <Refusal error={problems.error.message} />

  if (problems.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <Spinner aria-hidden />
        Looking for recent problems…
      </p>
    )
  }

  switch (state.status) {
    case 'sent':
      return <Sent issue={state.issue} link={state.link} />
    case 'reported-before':
      return <Done words={reportedBefore(state.issue)} />
    case 'editing':
    case 'sending':
    case 'not-sent':
      return (
        <>
          <Form report={report} problems={problems.data} />
          <Footer report={report} state={state} />
        </>
      )
    default:
      throw new Error('Unknown Report state.')
  }
}

function reportedBefore(issue: number) {
  return `You’ve reported this before (#${issue}).`
}

function Form({report, problems}: {report: Report; problems: ReportProblem[]}) {
  const pickerId = useId()
  const descriptionId = useId()
  // oxlint-disable-next-line react/hook-use-state -- read once, so the labels hold still while the dialog is open
  const [now] = useState(Date.now)
  const editing = report.state.status === 'editing'
  const required = report.choice === 'none'

  const items = [
    ...problems.map(problem => ({
      value: problem.fingerprint,
      label: problemLabel(problem, now),
    })),
    {value: 'none', label: SOMETHING_ELSE},
  ]

  return (
    <>
      <Field>
        <FieldLabel htmlFor={pickerId}>What went wrong?</FieldLabel>
        <Select
          items={items}
          value={report.choice}
          disabled={!editing}
          onValueChange={value => {
            if (value !== null) report.choose(value)
          }}
        >
          <SelectTrigger id={pickerId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map(item => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor={descriptionId}>
          {required ? 'What happened?' : 'What happened? (optional)'}
        </FieldLabel>
        <Textarea
          id={descriptionId}
          className="max-h-60"
          maxLength={DESCRIPTION_MAX_LENGTH}
          disabled={!editing}
          placeholder="What were you doing when it went wrong?"
          value={report.description}
          onChange={event => report.describe(event.target.value)}
        />
        <FieldDescription>
          Please don’t write your name or anything private.{' '}
          {report.description.length.toLocaleString('en-US')}/
          {DESCRIPTION_MAX_LENGTH.toLocaleString('en-US')}
        </FieldDescription>
      </Field>
      <Included />
      <ExactText report={report} />
    </>
  )
}

function Included() {
  return (
    <div className="text-sm">
      <p className="font-medium">What’s included</p>
      <ul className="mt-1 list-disc pl-5 text-muted-foreground">
        {INCLUDED.map(line => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-1 text-muted-foreground">
        Never your conversations, files, names, Settings or Tree titles.
      </p>
    </div>
  )
}

function ExactText({report}: {report: Report}) {
  function shown() {
    if (report.previewError !== null) return report.previewError

    if (report.preview === null) return 'Getting the exact text…'

    return report.preview.text ?? 'Write what went wrong to see the exact text.'
  }

  return (
    <Collapsible className="text-sm">
      <CollapsibleTrigger className="group/exact-text flex cursor-pointer items-center gap-1 text-muted-foreground select-none">
        <ChevronRightIcon className="size-3 shrink-0 transition-transform group-aria-expanded/exact-text:rotate-90" />
        Show exact text
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
          {shown()}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Footer({report, state}: {report: Report; state: ReportState}) {
  if (state.status === 'not-sent') return <NotSent report={report} {...state} />

  if (report.reported !== null) {
    return <Done words={reportedBefore(report.reported)} />
  }

  const sending = state.status === 'sending'

  return (
    <>
      <Refusal error={state.status === 'editing' ? state.refusal : null} />
      <DialogFooter className="items-center">
        {report.blocker !== null && (
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {report.blocker}
          </p>
        )}
        <Button
          disabled={sending || report.blocker !== null}
          onClick={report.send}
        >
          {sending ? 'Sending…' : 'Send'}
        </Button>
      </DialogFooter>
    </>
  )
}

function NotSent({
  report,
  reason,
  copied,
  refusal,
}: {report: Report} & Extract<ReportState, {status: 'not-sent'}>) {
  const {words, canOpenIssue} = notSentOf(reason)

  return (
    <>
      <p role="alert" className="text-sm text-destructive">
        {words}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={report.copy}>
          Copy
        </Button>
        {canOpenIssue && (
          <>
            <Button variant="outline" onClick={report.openIssue}>
              Open a GitHub issue
            </Button>
            <span className="text-sm text-muted-foreground">
              This needs a GitHub account.
            </span>
          </>
        )}
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {copied ? 'Copied.' : null}
      </p>
      <Refusal error={refusal} />
    </>
  )
}

function Sent({issue, link}: {issue: number; link: string | null}) {
  const words = `Sent as #${issue}`

  return (
    <Done
      words={
        link === null ? (
          `${words}.`
        ) : (
          <>
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="text-primary underline-offset-4 hover:underline"
            >
              {words}
            </a>
            .
          </>
        )
      }
    />
  )
}

function Done({words}: {words: ReactNode}) {
  return (
    <>
      <p role="status" className="text-sm">
        {words}
      </p>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
      </DialogFooter>
    </>
  )
}
