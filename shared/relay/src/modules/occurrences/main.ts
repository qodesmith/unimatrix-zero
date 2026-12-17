import {VersionSchema} from '@uz/contract/diagnostics'
import {z} from 'zod'

/**
 * Opens the one Occurrences comment on an issue and holds its counts as
 * JSON, so the next tally reads them back rather than the table.
 */
const MARKER = '<!-- unimatrix-zero-relay occurrences '

const MARKER_END = ' -->'

const CountsSchema = z.array(
  z.strictObject({
    version: VersionSchema,
    system: z.string().regex(/^[a-z\d]+-[a-z\d]+$/),
    reports: z.int().positive(),
  })
)

type Counts = z.infer<typeof CountsSchema>

/** Where a Report came from: its app version, and its platform and arch. */
export type Occurrence = Pick<Counts[number], 'version' | 'system'>

export function isOccurrences(body: string): boolean {
  return body.startsWith(MARKER)
}

function countsIn(body: string | null): Counts {
  if (body === null || !isOccurrences(body)) return []

  const json = body.slice(MARKER.length, body.indexOf(MARKER_END))

  try {
    const parsed = CountsSchema.safeParse(JSON.parse(json))

    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

function added(counts: Counts, {version, system}: Occurrence): Counts {
  const known = counts.some(
    row => row.version === version && row.system === system
  )

  const next = known
    ? counts.map(row =>
        row.version === version && row.system === system
          ? {...row, reports: row.reports + 1}
          : row
      )
    : [...counts, {version, system, reports: 1}]

  return next.toSorted(
    (a, b) =>
      a.version.localeCompare(b.version, 'en', {numeric: true}) ||
      a.system.localeCompare(b.system)
  )
}

/**
 * The Occurrences comment with one more Report counted. `previous` is the
 * comment as it stands, or null for the first tally on the issue.
 */
export function occurrencesWith(
  previous: string | null,
  occurrence: Occurrence
): string {
  const counts = added(countsIn(previous), occurrence)

  const rows = counts.map(
    ({version, system, reports}) =>
      `| \`${version}\` | \`${system}\` | ${reports} |`
  )

  return [
    `${MARKER}${JSON.stringify(counts)}${MARKER_END}`,
    '## Occurrences',
    '',
    'Reports matched to this issue after it was filed.',
    '',
    '| Version | System | Reports |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n')
}
