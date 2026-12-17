import type {Report} from '@uz/contract/reports'

import {reportBody, reportTitle} from '@uz/contract/reports'

/** What Copy gives and "Show exact text" shows: the issue as it'll be filed. */
export function reportText(report: Report): string {
  return `# ${reportTitle(report)}\n\n${reportBody(report)}`
}

/** GitHub turns away a new-issue link much longer than this. */
const ISSUE_LINK_MAX_LENGTH = 8000

const PASTE_HERE = 'Paste the report you copied from Unimatrix Zero here.'

function newIssueLink(report: Report, repo: string, body: string): string {
  const url = new URL(`https://github.com/${repo}/issues/new`)

  url.searchParams.set('title', reportTitle(report))
  url.searchParams.set('body', body)

  return url.href
}

/**
 * A GitHub new-issue page filled with the Report, for when the relay can't
 * file it. Past GitHub's length the body asks for the copied text instead.
 */
export function prefilledIssueLink(report: Report, repo: string): string {
  const full = newIssueLink(report, repo, reportBody(report))

  return full.length <= ISSUE_LINK_MAX_LENGTH
    ? full
    : newIssueLink(report, repo, PASTE_HERE)
}
