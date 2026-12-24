import {FingerprintSchema} from '@uz/contract/diagnostics'
import {z} from 'zod'

import {run} from './relay-run.ts'

const QUERY = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $endCursor, states: CLOSED) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        title
        stateReason
        duplicateOf { number }
        timelineItems(last: 1, itemTypes: CLOSED_EVENT) {
          nodes {
            ... on ClosedEvent {
              closer {
                ... on Commit { oid }
                ... on PullRequest { mergeCommit { oid } }
              }
            }
          }
        }
      }
    }
  }
}`

const CloserSchema = z
  .object({
    oid: z.string().optional(),
    mergeCommit: z.object({oid: z.string()}).nullish(),
  })
  .nullable()

const IssueSchema = z.object({
  number: z.int(),
  title: z.string(),
  stateReason: z.string().nullable(),
  duplicateOf: z.object({number: z.int()}).nullable(),
  timelineItems: z.object({nodes: z.array(z.object({closer: CloserSchema}))}),
})

const PagesSchema = z.array(
  z.object({
    data: z.object({
      repository: z.object({
        issues: z.object({nodes: z.array(IssueSchema)}),
      }),
    }),
  })
)

type Issue = z.infer<typeof IssueSchema>

function closingCommit({timelineItems}: Issue) {
  const closer = timelineItems.nodes[0]?.closer

  return closer?.oid ?? closer?.mergeCommit?.oid ?? null
}

/** The relay puts a Report's fingerprint in brackets in its issue's title. */
function fingerprintsOf(issues: Issue[]) {
  const found = issues.flatMap(({title}) => {
    const parsed = FingerprintSchema.safeParse(/\[([^\]]+)\]$/.exec(title)?.[1])

    return parsed.success ? [parsed.data] : []
  })

  return [...new Set(found)]
}

/**
 * GitHub names a closer only when a commit or a PR closed the issue with a
 * closing keyword, so one closed by hand adds nothing (ADR 0007).
 */
export async function fixedBy(
  root: string,
  commits: Set<string>,
  version: string
) {
  const pages = await run(
    [
      'gh',
      'api',
      'graphql',
      '--paginate',
      '--slurp',
      '-F',
      'owner={owner}',
      '-F',
      'name={repo}',
      '-f',
      `query=${QUERY}`,
    ],
    {cwd: root, quiet: true}
  )

  const issues = PagesSchema.parse(JSON.parse(pages)).flatMap(
    page => page.data.repository.issues.nodes
  )

  return issues
    .filter(issue => {
      const commit = closingCommit(issue)

      return (
        issue.stateReason === 'COMPLETED' &&
        commit !== null &&
        commits.has(commit)
      )
    })
    .map(issue => {
      const duplicates = issues.filter(
        other => other.duplicateOf?.number === issue.number
      )

      return {
        issue: issue.number,
        version,
        fingerprints: fingerprintsOf([issue, ...duplicates]),
        duplicates: duplicates.map(({number}) => number),
      }
    })
}
