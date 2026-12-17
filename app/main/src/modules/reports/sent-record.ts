import {FingerprintSchema, VersionSchema} from '@uz/contract/diagnostics'
import fs from 'node:fs'
import {z} from 'zod'

/** Oldest dropped past this, so the file stays small. */
const MOST_KEPT = 100

const SentEntrySchema = z.strictObject({
  issue: z.int().positive(),
  fingerprint: FingerprintSchema,
  version: VersionSchema,
  at: z.iso.datetime(),
})

type SentEntry = z.infer<typeof SentEntrySchema>

const SentRecordSchema = z.array(SentEntrySchema)

/**
 * The Reports this app sent, so it sends each fingerprint once per version
 * (ADR 0017). Its own file outside Diagnostics, so Clear diagnostics leaves it,
 * and never archived. A damaged file reads as empty.
 */
export function sentRecord(file: string) {
  function read(): SentEntry[] {
    try {
      return SentRecordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
    } catch {
      return []
    }
  }

  return {
    issueFor(fingerprint: string, version: string): number | null {
      const sent = read().findLast(
        entry => entry.fingerprint === fingerprint && entry.version === version
      )

      return sent?.issue ?? null
    },

    add(entry: SentEntry) {
      const temporary = `${file}.tmp`

      fs.writeFileSync(
        temporary,
        JSON.stringify([...read(), entry].slice(-MOST_KEPT), null, 2)
      )
      fs.renameSync(temporary, file)
    },
  }
}
