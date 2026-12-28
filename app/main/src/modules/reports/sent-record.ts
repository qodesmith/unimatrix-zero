import type {Fixed} from '@uz/contract/manifest'

import {compareVersions} from '@uz/app-bundle'
import {FingerprintSchema, VersionSchema} from '@uz/contract/diagnostics'
import fs from 'node:fs'
import {z} from 'zod'

const MOST_KEPT = 100

const SentEntrySchema = z.strictObject({
  issue: z.int().positive(),
  fingerprint: FingerprintSchema.nullable(),
  version: VersionSchema,
  at: z.iso.datetime(),
})

type SentEntry = z.infer<typeof SentEntrySchema>

const SentRecordSchema = z.array(SentEntrySchema)

function fixes(fix: Fixed, sent: SentEntry, version: string) {
  const sameProblem =
    [fix.issue, ...fix.duplicates].includes(sent.issue) ||
    (sent.fingerprint !== null && fix.fingerprints.includes(sent.fingerprint))

  return (
    sameProblem &&
    compareVersions(sent.version, fix.version) < 0 &&
    compareVersions(fix.version, version) <= 0
  )
}

export function sentRecord(file: string) {
  function read(): SentEntry[] {
    try {
      return SentRecordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
    } catch {
      return []
    }
  }

  function write(entries: SentEntry[]) {
    const temporary = `${file}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(entries, null, 2))
    fs.renameSync(temporary, file)
  }

  return {
    issueFor(fingerprint: string, version: string): number | null {
      const sent = read().findLast(
        entry => entry.fingerprint === fingerprint && entry.version === version
      )

      return sent?.issue ?? null
    },

    add(entry: SentEntry) {
      write([...read(), entry].slice(-MOST_KEPT))
    },

    fixedBy(fixed: Fixed[], version: string) {
      const issues = read()
        .filter(entry => fixed.some(fix => fixes(fix, entry, version)))
        .map(({issue}) => issue)

      return [...new Set(issues)]
    },

    forget(issues: number[]) {
      if (issues.length === 0) return

      write(read().filter(({issue}) => !issues.includes(issue)))
    },
  }
}
