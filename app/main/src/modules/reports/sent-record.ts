import {FingerprintSchema, VersionSchema} from '@uz/contract/diagnostics'
import fs from 'node:fs'
import {z} from 'zod'

/** Oldest dropped past this, so the file stays small. */
const MOST_KEPT = 100

const SentReportSchema = z.strictObject({
  issue: z.int().positive(),
  fingerprint: FingerprintSchema,
  version: VersionSchema,
  at: z.iso.datetime(),
})

type SentReport = z.infer<typeof SentReportSchema>

const SentRecordSchema = z.array(SentReportSchema)

/**
 * The Reports this app sent, so it sends each fingerprint once per version
 * (ADR 0017). Its own file outside Diagnostics, so Clear diagnostics leaves it,
 * and never archived. A damaged file reads as empty.
 */
export function sentRecord(file: string) {
  function read(): SentReport[] {
    try {
      return SentRecordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
    } catch {
      return []
    }
  }

  return {
    issueFor(fingerprint: string, version: string): number | null {
      const sent = read().findLast(
        report =>
          report.fingerprint === fingerprint && report.version === version
      )

      return sent?.issue ?? null
    },

    add(report: SentReport) {
      const temporary = `${file}.tmp`

      fs.writeFileSync(
        temporary,
        JSON.stringify([...read(), report].slice(-MOST_KEPT), null, 2)
      )
      fs.renameSync(temporary, file)
    },
  }
}
