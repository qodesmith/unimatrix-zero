import type {Context} from './release-context.ts'

import {z} from 'zod'

const COMMITS_PER_QUERY = 50

const PullRequestSchema = z.object({
  number: z.int(),
  title: z.string(),
  body: z.string(),
  merged: z.boolean(),
})

const AnswerSchema = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z
        .object({
          associatedPullRequests: z.object({nodes: z.array(PullRequestSchema)}),
        })
        .nullable()
    ),
  }),
})

interface Commit {
  id: string
  message: string
}

async function commitsSince({repo}: Context, baseline: string) {
  const log = await repo.git(
    'log',
    '--reverse',
    '--format=%H%n%B%x00',
    `${baseline}..HEAD`
  )

  return log
    .split('\0')
    .map(entry => entry.trim())
    .filter(Boolean)
    .map((entry): Commit => {
      const [id = '', ...message] = entry.split('\n')

      return {id, message: message.join('\n').trim()}
    })
}

async function mergedPullRequests(context: Context, commits: Commit[]) {
  const fields = commits.map(
    ({id}, at) =>
      `c${at}: object(oid: "${id}") { ... on Commit { associatedPullRequests(first: 10) { nodes { number title body merged } } } }`
  )

  const answer = await context.gh([
    'api',
    'graphql',
    '-F',
    'owner={owner}',
    '-F',
    'name={repo}',
    '-f',
    `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join('\n')} } }`,
  ])

  const {repository} = AnswerSchema.parse(JSON.parse(answer)).data

  return commits.map((_, at) =>
    (repository[`c${at}`]?.associatedPullRequests.nodes ?? []).filter(
      ({merged}) => merged
    )
  )
}

/**
 * What each merged PR since the baseline says, oldest first, or a commit's own
 * message when it has no PR.
 */
export async function changesSinceBundle(context: Context, baseline: string) {
  const commits = await commitsSince(context, baseline)
  const changes = new Map<number | string, string>()

  for (let from = 0; from < commits.length; from += COMMITS_PER_QUERY) {
    const batch = commits.slice(from, from + COMMITS_PER_QUERY)
    const pullRequests = await mergedPullRequests(context, batch)

    for (const [at, {id, message}] of batch.entries()) {
      const found = pullRequests[at] ?? []

      if (found.length === 0) changes.set(id, message)

      for (const {number, title, body} of found) {
        changes.set(number, `${title}\n\n${body}`.trim())
      }
    }
  }

  return [...changes.values()]
}
