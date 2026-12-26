import type {Settled} from './review-pr-findings.ts'

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'

const CODE = /(```[\s\S]*?```|`[^`\n]*`)/

/**
 * Keeps an `@name` in a finding from notifying whoever has that login: GitHub
 * reads a mention anywhere outside code.
 */
export function withoutMentions(text: string) {
  return text
    .split(CODE)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replaceAll(/@(?=[\w-])/g, '@\u200B')
    )
    .join('')
}

export function placeOf({path, line, endLine}: Settled) {
  return endLine === undefined
    ? `${path}:${line}`
    : `${path}:${line}-${endLine}`
}

export function commentOf(finding: Settled) {
  const {severity, title, problem, evidence, fix, rule, verified} = finding
  const label = severity === 'must-fix' ? 'Must fix' : 'Worth fixing'

  const parts = [`**${label}: ${title}**`, problem]

  if (fix !== undefined) parts.push(`**Fix:** ${fix}`)

  if (rule) parts.push(`**Rule:** \`${rule.file}\`: “${rule.quote}”`)

  if (!verified) parts.push('_No second agent checked this one._')

  parts.push(
    `<details><summary>How it was found</summary>\n\n${evidence}\n\n</details>`
  )

  return withoutMentions(parts.join('\n\n'))
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function summary(findings: readonly Settled[]) {
  if (findings.length === 0) return 'No problems found.'

  const mustFix = findings.filter(({severity}) => severity === 'must-fix')

  return `${plural(findings.length, 'finding')}, ${mustFix.length} to fix before merging.`
}

function inlineComment(finding: Settled) {
  const {path, line, endLine} = finding
  const body = commentOf(finding)

  return endLine === undefined
    ? {path, side: 'RIGHT', body, line}
    : {
        path,
        side: 'RIGHT',
        body,
        line: endLine,
        start_line: line,
        start_side: 'RIGHT',
      }
}

/** The body GitHub's "create a review" call takes. */
export function reviewPayload(input: {
  head: string
  event: ReviewEvent
  findings: readonly Settled[]
  notes: readonly string[]
}) {
  const {head, event, findings, notes} = input
  const elsewhere = findings.filter(({inline}) => !inline)

  return {
    commit_id: head,
    event,
    body: [
      summary(findings),
      ...notes,
      ...elsewhere.map(
        finding => `### \`${placeOf(finding)}\`\n\n${commentOf(finding)}`
      ),
    ].join('\n\n'),
    comments: findings.filter(({inline}) => inline).map(inlineComment),
  }
}
