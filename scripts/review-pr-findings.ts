import type {ChangedFile} from './review-pr-diff.ts'
import type {Lens} from './review-pr-lenses.ts'

import {z} from 'zod'

import {changedRange} from './review-pr-diff.ts'
import {LENSES, RULE_CATEGORIES} from './review-pr-lenses.ts'

const Severity = z.enum(['must-fix', 'worth-fixing'])

const Rule = z.strictObject({
  file: z.string(),
  quote: z.string().min(12),
})

const Raised = z.strictObject({
  path: z.string(),
  line: z.int().positive(),
  endLine: z.int().positive().optional(),
  severity: Severity,
  category: z.string(),
  title: z.string().min(1),
  problem: z.string().min(1),
  evidence: z.string().min(1),
  fix: z.string().optional(),
  rule: Rule.optional(),
})

export type Raised = z.infer<typeof Raised>

export function answerOf(lens: Lens) {
  return z.strictObject({
    findings: z.array(Raised.extend({category: z.enum(LENSES[lens])})),
  })
}

export const Verdicts = z.strictObject({
  verdicts: z.array(
    z.strictObject({
      id: z.string(),
      verdict: z.enum(['confirmed', 'wrong', 'duplicate']),
      duplicateOf: z.string().optional(),
      severity: Severity,
      reason: z.string(),
    })
  ),
})

export type Verdict = z.infer<typeof Verdicts>['verdicts'][number]

export interface Finding extends Raised {
  id: string
  lens: Lens
  /** Whether the line is one the PR changed, so GitHub takes a comment on it. */
  inline: boolean
}

export interface Settled extends Finding {
  /** False when no second agent gave a verdict on it. */
  verified: boolean
}

export interface Dropped {
  finding: Finding
  reason: string
}

function flat(text: string) {
  return text.replaceAll(/\s+/g, ' ').trim()
}

/** Finds the text of a rule file on the base branch, or null without one. */
export type RuleText = (file: string) => string | null

function holds(ruleText: RuleText, rule: z.infer<typeof Rule>) {
  const text = ruleText(rule.file)

  return text !== null && flat(text).includes(flat(rule.quote))
}

function placed(finding: Raised, files: readonly ChangedFile[]) {
  const {path, line, endLine} = finding
  const range = changedRange(files, path, line)

  if (!range) return {inline: false, line, endLine}

  const end = Math.min(endLine ?? line, range.end)

  return {inline: true, line, endLine: end > line ? end : undefined}
}

/**
 * Checks by code what a model gets wrong most: whether a cited rule exists on
 * the base branch, and whether the line is one the PR changed.
 */
export function checkFindings(input: {
  raised: readonly {lens: Lens; findings: readonly Raised[]}[]
  files: readonly ChangedFile[]
  ruleText: RuleText
}) {
  const {raised, files, ruleText} = input
  const kept: Finding[] = []
  const dropped: Dropped[] = []

  for (const {lens, findings} of raised) {
    for (const [index, one] of findings.entries()) {
      const rule = one.rule && holds(ruleText, one.rule) ? one.rule : undefined

      const finding: Finding = {
        ...one,
        ...placed(one, files),
        rule,
        lens,
        id: `${lens}-${index + 1}`,
      }

      if (rule === undefined && RULE_CATEGORIES.has(one.category)) {
        dropped.push({
          finding,
          reason: 'It rests on a written rule, and the base branch has none.',
        })
      } else {
        kept.push(finding)
      }
    }
  }

  return {kept, dropped}
}

/**
 * Applies the verdicts. A finding with none stays, marked unverified, and a
 * duplicate goes only when the finding it repeats was confirmed.
 */
export function settle(
  findings: readonly Finding[],
  verdicts: readonly Verdict[]
) {
  const byId = new Map(verdicts.map(verdict => [verdict.id, verdict]))
  const kept: Settled[] = []
  const dropped: Dropped[] = []

  for (const finding of findings) {
    const verdict = byId.get(finding.id)

    const twin =
      verdict?.verdict === 'duplicate'
        ? byId.get(verdict.duplicateOf ?? '')
        : undefined

    if (!verdict) {
      kept.push({...finding, verified: false})
    } else if (verdict.verdict === 'wrong') {
      dropped.push({finding, reason: verdict.reason})
    } else if (twin?.verdict === 'confirmed') {
      dropped.push({finding, reason: `It repeats ${twin.id}.`})
    } else {
      kept.push({...finding, severity: verdict.severity, verified: true})
    }
  }

  return {kept: kept.toSorted(bySeverityThenPlace), dropped}
}

function bySeverityThenPlace(a: Settled, b: Settled) {
  return (
    a.severity.localeCompare(b.severity) ||
    a.path.localeCompare(b.path) ||
    a.line - b.line
  )
}
