import type {TextStart} from '../preview-queries'
import type {FileAt} from '../tree-files-store'
import type {TreeFileDetails} from '@uz/contract/tree-files'
import type {ReactNode} from 'react'

import {Refusal} from '#modules/bridge/main'
import {ReplyMarkdown} from '#modules/markdown/main'
import {Button} from '#shadcn/ui/button'
import {Spinner} from '#shadcn/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#shadcn/ui/table'
import {formatSize} from '@uz/contract/sizes'

import {codeMarkdown, markdownStart} from '../code-preview'
import {delimiterOf, parseDelimited} from '../csv'
import {useTextStart} from '../preview-queries'

const CSV_ROWS_SHOWN = 500

const CSV_COLUMNS_SHOWN = 50

function csvCut(rows: number, columns: number) {
  const cuts = [
    ...(rows > CSV_ROWS_SHOWN ? [`${CSV_ROWS_SHOWN} rows of ${rows}`] : []),
    ...(columns > CSV_COLUMNS_SHOWN
      ? [`${CSV_COLUMNS_SHOWN} columns of ${columns}`]
      : []),
  ]

  return cuts.length === 0
    ? null
    : `Showing the first ${cuts.join(' and the first ')}.`
}

function CsvTable({text, path}: {text: string; path: string}) {
  const rows = parseDelimited(text, delimiterOf(path))
  const [header = [], ...body] = rows
  const shown = body.slice(0, CSV_ROWS_SHOWN)
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 0)
  const cut = csvCut(body.length, columns)

  return (
    <div className="flex flex-col gap-2">
      {cut && <p className="text-xs text-muted-foreground">{cut}</p>}
      <Table className="text-xs">
        <TableHeader>
          <TableRow>
            {header.slice(0, CSV_COLUMNS_SHOWN).map((cell, column) => (
              // oxlint-disable-next-line react/no-array-index-key -- a column is its place in the row
              <TableHead key={column} scope="col">
                {cell}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row, line) => (
            // oxlint-disable-next-line react/no-array-index-key -- a row is its place in the file
            <TableRow key={line}>
              {row.slice(0, CSV_COLUMNS_SHOWN).map((cell, column) => (
                // oxlint-disable-next-line react/no-array-index-key -- a column is its place in the row
                <TableCell key={column} className="whitespace-pre-wrap">
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export type TextView =
  {kind: 'markdown' | 'csv'} | {kind: 'code'; language: string}

function Code({language, start}: {language: string; start: TextStart}) {
  const markdown = codeMarkdown(language, start)

  if (markdown !== null) {
    return <ReplyMarkdown text={markdown} streaming={false} />
  }

  return (
    <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed">
      {start.text}
    </pre>
  )
}

interface BodyProps {
  view: TextView
  path: string
  start: TextStart
}

function Body({view, path, start}: BodyProps) {
  switch (view.kind) {
    case 'markdown':
      return <ReplyMarkdown text={start.text} streaming={false} />
    case 'csv':
      return <CsvTable text={start.text} path={path} />
    case 'code':
      return <Code language={view.language} start={start} />
    default:
      throw new Error('Unknown text preview.')
  }
}

export interface TextPreviewProps {
  at: FileAt
  details: TreeFileDetails
  view: TextView
  onOpen: (() => void) | null
}

export function TextPreview({at, details, view, onOpen}: TextPreviewProps) {
  const start = useTextStart(at, details)

  if (start.isPending) return <Spinner />

  if (start.isError) return <Refusal error={start.error.message} />

  const shown =
    view.kind === 'markdown' ? markdownStart(start.data) : start.data

  let cut: ReactNode = null

  if (shown.shownSize < details.size) {
    cut = (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
        <p>
          Showing the first {formatSize(shown.shownSize)} of{' '}
          {formatSize(details.size)}.
        </p>
        {onOpen && (
          <Button variant="outline" size="xs" onClick={onOpen}>
            Open to see the rest
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {cut}
      <Body view={view} path={details.path} start={shown} />
    </div>
  )
}
