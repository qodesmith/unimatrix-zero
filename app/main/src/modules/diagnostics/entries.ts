import type {DiagnosticEntry} from '@uz/contract/diagnostics'

import {DiagnosticEntrySchema} from '@uz/contract/diagnostics'
import {MIB} from '@uz/contract/sizes'
import fs from 'node:fs'
import path from 'node:path'

const KEEP_FOR_MS = 14 * 24 * 60 * 60 * 1000

const MAX_BYTES = 5 * MIB

function entryOf(line: string): DiagnosticEntry[] {
  try {
    const parsed = DiagnosticEntrySchema.safeParse(JSON.parse(line))

    return parsed.success ? [parsed.data] : []
  } catch {
    return []
  }
}

function lineOf(entry: DiagnosticEntry) {
  return `${JSON.stringify(entry)}\n`
}

/** The newest whole entries of the last 14 days that fit in `MAX_BYTES`. */
function kept(entries: DiagnosticEntry[], now: Date): DiagnosticEntry[] {
  const since = now.getTime() - KEEP_FOR_MS

  const newestFirst = entries
    .filter(({at}) => Date.parse(at) >= since)
    .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))

  const fit: DiagnosticEntry[] = []
  let bytes = 0

  for (const entry of newestFirst) {
    bytes += Buffer.byteLength(lineOf(entry))

    if (bytes > MAX_BYTES) break

    fit.unshift(entry)
  }

  return fit
}

/**
 * One entry per line. A line that isn't an entry is dropped on read. Trims
 * whenever an entry has aged out or the file has passed `MAX_BYTES`, so a
 * burst of errors doesn't rewrite the file for each one.
 */
export function entriesFile(folder: string, now: () => Date) {
  const file = path.join(folder, 'diagnostics.jsonl')
  let oldestAt = Infinity

  function read(): DiagnosticEntry[] {
    if (!fs.existsSync(file)) return []

    return fs.readFileSync(file, 'utf8').split('\n').flatMap(entryOf)
  }

  function trim() {
    const entries = kept(read(), now())
    const temporary = `${file}.tmp`

    fs.writeFileSync(temporary, entries.map(lineOf).join(''))
    fs.renameSync(temporary, file)
    oldestAt = entries.reduce(
      (oldest, {at}) => Math.min(oldest, Date.parse(at)),
      Infinity
    )
  }

  function needsTrim() {
    return (
      oldestAt < now().getTime() - KEEP_FOR_MS ||
      fs.statSync(file).size > MAX_BYTES
    )
  }

  return {
    read,
    trim,

    clear() {
      fs.rmSync(file, {force: true})
      oldestAt = Infinity
    },

    append(entry: DiagnosticEntry) {
      fs.appendFileSync(file, lineOf(entry))
      oldestAt = Math.min(oldestAt, Date.parse(entry.at))

      if (needsTrim()) trim()
    },
  }
}
