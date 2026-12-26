import {extensionOf} from './file-kinds'

interface Reading {
  rows: string[][]
  row: string[]
  field: string
  quoted: boolean
}

function endField(reading: Reading) {
  reading.row.push(reading.field)
  reading.field = ''
}

function endRow(reading: Reading) {
  endField(reading)
  reading.rows.push(reading.row)
  reading.row = []
}

function readQuoted(reading: Reading, text: string, at: number) {
  const char = text.charAt(at)

  if (char !== '"') {
    reading.field += char

    return 1
  }

  if (text[at + 1] === '"') {
    reading.field += '"'

    return 2
  }

  reading.quoted = false

  return 1
}

export function delimiterOf(path: string) {
  return extensionOf(path) === 'tsv' ? '\t' : ','
}

export function parseDelimited(text: string, delimiter: ',' | '\t') {
  const reading: Reading = {rows: [], row: [], field: '', quoted: false}
  let at = 0

  while (at < text.length) {
    const char = text.charAt(at)

    if (reading.quoted) {
      at += readQuoted(reading, text, at)
      continue
    }

    if (char === '"' && reading.field === '') reading.quoted = true
    else if (char === delimiter) endField(reading)
    else if (char === '\n') endRow(reading)
    else if (char !== '\r' || text[at + 1] !== '\n') reading.field += char

    at += 1
  }

  if (reading.field !== '' || reading.row.length > 0 || reading.quoted) {
    endRow(reading)
  }

  return reading.rows
}

export const CSV_ROWS_SHOWN = 500

export const CSV_COLUMNS_SHOWN = 50

export function csvCut(rows: number, columns: number) {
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
