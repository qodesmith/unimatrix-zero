import type {GitHub, IssueHit} from '#modules/github/main'
import type {Report} from '@uz/contract/reports'

import {isOccurrences, occurrencesWith} from '#modules/occurrences/main'
import {
  reportBody,
  reportDescription,
  reportLabels,
  reportTitle,
} from '@uz/contract/reports'

import {isOlder} from './fixed'

export interface Filed {
  issue: number
  created: boolean
}

export type FixedIn = (issue: number) => Promise<string | null>

/**
 * GitHub's search is fuzzy on hyphens, so a hit counts only when its title
 * holds the exact `[fp-…]` token.
 */
async function newestMatch(
  github: GitHub,
  fingerprint: string
): Promise<IssueHit | null> {
  const token = `[${fingerprint}]`

  try {
    const hits = await github.searchTitles(fingerprint)

    const [newest] = hits
      .filter(hit => hit.title.includes(token))
      .toSorted((a, b) => b.number - a.number)

    return newest ?? null
  } catch {
    return null
  }
}

async function bestEffort(call: () => Promise<void>): Promise<void> {
  try {
    await call()
  } catch {
    // GitHub's secondary limits can refuse a comment; the Report is filed.
  }
}

async function tally(
  github: GitHub,
  issue: number,
  report: Report
): Promise<void> {
  await bestEffort(async () => {
    const comments = await github.comments(issue)
    const existing = comments.find(({body}) => isOccurrences(body ?? ''))

    const body = occurrencesWith(existing?.body ?? null, {
      version: report.appVersion,
      system: `${report.platform}-${report.arch}`,
    })

    await (existing
      ? github.editComment(existing.id, body)
      : github.addComment(issue, body))
  })

  if (report.description !== null) {
    await bestEffort(async () => {
      await github.addComment(issue, reportDescription(report))
    })
  }
}

async function regressionOf(
  match: IssueHit,
  report: Report,
  fixedIn: FixedIn
): Promise<string | null> {
  if (match.state !== 'closed' || match.state_reason !== 'completed') {
    return null
  }

  const fixed = await fixedIn(match.number)

  return fixed !== null && !isOlder(report.appVersion, fixed) ? fixed : null
}

/**
 * A Report whose fingerprint an issue already holds is tallied there, not filed
 * again (ADR 0017).
 */
export async function fileReport(
  github: GitHub,
  report: Report,
  fixedIn: FixedIn
): Promise<Filed> {
  const issue = {
    title: reportTitle(report),
    body: reportBody(report),
    labels: reportLabels(report),
  }

  const match =
    report.error === null
      ? null
      : await newestMatch(github, report.error.fingerprint)

  if (match === null) {
    return {issue: await github.createIssue(issue), created: true}
  }

  const regression = await regressionOf(match, report, fixedIn)

  if (regression !== null) {
    const body = `A regression of #${match.number}, fixed in ${regression}.\n\n${issue.body}`

    return {issue: await github.createIssue({...issue, body}), created: true}
  }

  await tally(github, match.number, report)

  return {issue: match.number, created: false}
}
