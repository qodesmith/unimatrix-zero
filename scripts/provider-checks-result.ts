import {z} from 'zod'

export type CheckStatus = 'passed' | 'failed' | 'not run'

/**
 * `not needed` is a check left out on purpose, which passes only when no pin
 * moved.
 */
export type LiveCheckStatus = CheckStatus | 'not needed'

const VERDICTS = ['holds', 'stale', 'not reviewed', 'not needed'] as const

export interface Review {
  id: string
  /**
   * `not reviewed` is a review that ran and gave no verdict. `not needed` is
   * an entry left out on purpose, which passes only when no pin moved.
   */
  verdict: (typeof VERDICTS)[number]
  reason: string
}

export interface Result {
  head: string | null
  pinChanges: string[]
  gatedFiles: string[]
  checks: {id: string; status: LiveCheckStatus}[]
  /** Null for a run of every live test. */
  narrowed: {ran: string[]; notNeeded: number} | null
  retried: string[]
  reviews: Review[]
  whyKept: string | null
  everydayTests: CheckStatus
}

const MARKER = /<!-- provider-checks (\{.*?\}) -->/

const Marker = z.object({head: z.string(), passed: z.boolean()})

export function passed(result: Result) {
  const pinMoved = result.pinChanges.length > 0

  return (
    result.checks.every(
      check =>
        check.status === 'passed' ||
        (check.status === 'not needed' && !pinMoved)
    ) &&
    result.reviews.every(
      review =>
        review.verdict === 'holds' ||
        (review.verdict === 'not needed' && !pinMoved)
    ) &&
    result.whyKept === null &&
    result.everydayTests === 'passed'
  )
}

function counts(values: string[]) {
  const tally = new Map<string, number>()

  for (const value of values) tally.set(value, (tally.get(value) ?? 0) + 1)

  return [...tally].map(([value, count]) => `${count} ${value}`).join(', ')
}

function reviewLine(reviews: Review[]) {
  const tally = VERDICTS.flatMap(verdict => {
    const count = reviews.filter(review => review.verdict === verdict).length

    return count > 0 ? [`${count} ${verdict}`] : []
  }).join(', ')

  const why = reviews.find(review => review.verdict === 'not needed')?.reason

  return `${tally || 'none'}${why ? `: ${why}` : ''}`
}

function escaped(text: string) {
  return text.replaceAll('|', String.raw`\|`).replaceAll('\n', ' ')
}

function listed(title: string) {
  return `- ${title.replaceAll('<', '&lt;')}`
}

function recordingsLine(result: Result) {
  if (result.whyKept !== null)
    return `kept the old ones, since ${result.whyKept}`

  return result.narrowed
    ? 're-recorded, those of the live tests that ran'
    : 're-recorded'
}

export function renderResult(result: Result) {
  const marker = result.head
    ? [
        `<!-- provider-checks ${JSON.stringify({head: result.head, passed: passed(result)})} -->`,
      ]
    : []

  const unsettled = result.reviews.filter(
    review => review.verdict === 'stale' || review.verdict === 'not reviewed'
  )

  return [
    `## Provider checks: ${passed(result) ? 'passed' : 'failed'}`,
    '',
    ...(result.head ? [`For ${result.head}.`] : []),
    ...(result.pinChanges.length > 0
      ? [`Pins: ${result.pinChanges.join(', ')}.`]
      : []),
    ...(result.gatedFiles.length > 0
      ? [
          `Live tests, recorders or recordings changed: ${result.gatedFiles.length}.`,
        ]
      : []),
    '',
    `**Recordings:** ${recordingsLine(result)}`,
    ...(result.narrowed
      ? [
          '',
          `**Live tests:** ${result.narrowed.ran.length} ran, ${result.narrowed.notNeeded} not needed: no pin moved`,
          '',
          ...result.narrowed.ran.map(listed),
        ]
      : []),
    '',
    `**Everyday tests:** ${result.everydayTests}`,
    '',
    `**Live checks:** ${counts(result.checks.map(check => check.status)) || 'none'}`,
    '',
    '| Entry | Live check |',
    '| --- | --- |',
    ...result.checks.flatMap(check =>
      check.status === 'not needed'
        ? []
        : [`| \`${check.id}\` | ${check.status} |`]
    ),
    ...(result.retried.length > 0
      ? [
          '',
          `**Passed on a retry:** ${result.retried.length}`,
          '',
          ...result.retried.map(listed),
        ]
      : []),
    '',
    `**Review:** ${reviewLine(result.reviews)}`,
    ...(unsettled.length > 0
      ? [
          '',
          '| Entry | Review | Why |',
          '| --- | --- | --- |',
          ...unsettled.map(
            review =>
              `| \`${review.id}\` | ${review.verdict} | ${escaped(review.reason)} |`
          ),
        ]
      : []),
    ...(marker.length > 0 ? ['', ...marker] : []),
    '',
  ].join('\n')
}

function markerOf(body: string) {
  const json = MARKER.exec(body)?.[1]

  if (json === undefined) return null

  try {
    return Marker.parse(JSON.parse(json))
  } catch {
    return null
  }
}

export interface Comment {
  login: string
  body: string
}

export interface Cause {
  file: string
  why: string
}

export type Since = {ancestor: false} | {ancestor: true; causes: Cause[]}

function earlierResultVerdict(
  owner: string,
  head: string,
  from: string,
  since: Since
) {
  const rerun = `Check out ${head} and run \`bun run provider-checks\`.`

  if (!since.ancestor) {
    return {
      pass: false,
      reason: `${owner}'s provider-checks passed on ${from}, which is no longer in this PR's history. ${rerun}`,
    }
  }

  if (since.causes.length > 0) {
    return {
      pass: false,
      reason: [
        `${owner}'s provider-checks passed on ${from}, but these changes since need a new run:`,
        ...since.causes.map(({file, why}) => `  ${file}: ${why}`),
        rerun,
      ].join('\n'),
    }
  }

  return {
    pass: true,
    reason: `${owner}'s provider-checks passed on ${from}, and nothing since needs a new run, so that result carries over to ${head}.`,
  }
}

export async function gateVerdict(input: {
  owner: string
  head: string
  comments: Comment[]
  changesSince: (commit: string) => Promise<Since>
}) {
  const {owner, head, comments, changesSince} = input

  const results = comments
    .filter(comment => comment.login === owner)
    .flatMap(comment => {
      const marker = markerOf(comment.body)

      return marker ? [marker] : []
    })

  const latest =
    results.findLast(result => result.head === head) ?? results.at(-1)

  if (!latest) {
    return {
      pass: false,
      reason: `No provider-checks result from ${owner} for ${head}. Check out this commit and run \`bun run provider-checks\`.`,
    }
  }

  if (!latest.passed) {
    return {
      pass: false,
      reason: `${owner}'s provider-checks on ${latest.head} found a failing check, a stale entry, a recording it kept or a failing everyday test.`,
    }
  }

  return latest.head === head
    ? {pass: true, reason: `${owner}'s provider-checks passed on ${head}.`}
    : earlierResultVerdict(
        owner,
        head,
        latest.head,
        await changesSince(latest.head)
      )
}
