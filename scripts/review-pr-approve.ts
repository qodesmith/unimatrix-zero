import type {ReviewEvent} from './review-pr-comment.ts'
import type {Settled} from './review-pr-findings.ts'

import {stripVTControlCharacters} from 'node:util'

import {placeOf} from './review-pr-comment.ts'

type Ask = (question: string) => Promise<string>

function shown(finding: Settled, position: string) {
  const {severity, category, lens, title, problem, evidence, fix, rule} =
    finding

  const lines = [
    '',
    `${position}  ${severity}  ${lens}/${category}${finding.verified ? '' : '  NOT VERIFIED'}`,
    title,
    placeOf(finding) + (finding.inline ? '' : '  (goes in the review’s body)'),
    '',
    problem,
    '',
    `Evidence: ${evidence}`,
  ]

  if (fix !== undefined) lines.push('', `Fix: ${fix}`)

  if (rule) lines.push('', `Rule: ${rule.file}: “${rule.quote}”`)

  // Text a PR influenced could otherwise move the cursor or hide a line.
  return stripVTControlCharacters(lines.join('\n'))
}

async function choose<Choice>(
  ask: Ask,
  question: string,
  choices: Readonly<Record<string, Choice>>
) {
  for (;;) {
    const answer = await ask(question)
    const choice = choices[answer.trim().toLowerCase()]

    if (choice !== undefined) return choice
  }
}

/** Walks the findings one by one, and gives back the ones to post. */
export async function chooseFindings(
  findings: readonly Settled[],
  ask: Ask,
  show: (text: string) => void
) {
  const chosen: Settled[] = []

  for (const [index, finding] of findings.entries()) {
    show(shown(finding, `${index + 1}/${findings.length}`))

    const action = await choose(ask, '\n[k]eep, [d]rop or [e]dit? ', {
      k: 'keep',
      d: 'drop',
      e: 'edit',
    })

    if (action === 'keep') chosen.push(finding)

    if (action === 'edit') {
      const title = await ask(`Title (Enter keeps it): `)
      const problem = await ask('Problem (Enter keeps it): ')

      chosen.push({
        ...finding,
        title: title.trim() || finding.title,
        problem: problem.trim() || finding.problem,
      })
    }
  }

  return chosen
}

/** GitHub takes only a comment from a PR's own author, or once it's closed. */
export async function chooseEvent(
  commentOnly: boolean,
  ask: Ask
): Promise<ReviewEvent | null> {
  if (commentOnly) {
    return choose(ask, '\nPost it as a comment? [y/n] ', {
      y: 'COMMENT',
      n: null,
    })
  }

  return choose(
    ask,
    '\nPost it as [a]pprove, [r]equest changes, [c]omment, or [n]ot at all? ',
    {a: 'APPROVE', r: 'REQUEST_CHANGES', c: 'COMMENT', n: null}
  )
}
