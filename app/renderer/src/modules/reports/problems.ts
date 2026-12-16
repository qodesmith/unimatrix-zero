import type {
  ReportProblem,
  ReportProblemChoice,
  ReportSendResult,
} from '@uz/contract/commands'
import type {Crash} from '@uz/contract/diagnostics'
import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

/** Where "Report a problem…" was opened from, which picks its problem. */
export type ReportFor =
  | {kind: 'something-else'}
  | {kind: 'crash'; process: Crash['process']}
  | {kind: 'still-wont-start'; provider: ProviderId}
  | {kind: 'own-files-unreadable'}

export type NotSentReason = Extract<
  ReportSendResult,
  {status: 'not-sent'}
>['reason']

/** What the user picked and wrote, which main builds the Report from. */
export interface ReportRequest {
  problem: ReportProblemChoice
  description: string
}

const MINUTE_MS = 60_000

const HOUR = 60

const DAY = 24 * HOUR

function counted(count: number, unit: string) {
  return count === 1 ? `1 ${unit} ago` : `${count} ${unit}s ago`
}

function howLongAgo(at: string, now: number) {
  const minutes = Math.floor((now - Date.parse(at)) / MINUTE_MS)

  if (minutes < 1) return 'just now'

  if (minutes < HOUR) return counted(minutes, 'minute')

  if (minutes < DAY) return counted(Math.floor(minutes / HOUR), 'hour')

  const days = Math.floor(minutes / DAY)

  return days === 1 ? 'yesterday' : counted(days, 'day')
}

function whatWentWrong({process, provider, fatal, code}: ReportProblem) {
  if (code === 'own-files-unreadable') {
    return 'Unimatrix Zero couldn’t read its own files'
  }

  if (provider !== null) {
    const name = PROVIDER_NAMES[provider]

    if (code === 'program-wont-start') return `${name} couldn’t start`

    return fatal ? `${name} stopped working` : `A Reply from ${name} failed`
  }

  if (!fatal) return 'Something went wrong in the app'

  return process === 'renderer'
    ? 'The window crashed'
    : 'Unimatrix Zero quit unexpectedly'
}

/** The problem in words a non-developer knows, and how long ago it was. */
export function problemLabel(problem: ReportProblem, now: number) {
  return `${whatWentWrong(problem)} · ${howLongAgo(problem.at, now)}`
}

export function newestFirst(problems: ReportProblem[]) {
  return problems.toSorted((a, b) => b.at.localeCompare(a.at))
}

function newest(
  problems: ReportProblem[],
  matches: (problem: ReportProblem) => boolean
) {
  return newestFirst(problems).find(matches) ?? null
}

function wanted(problems: ReportProblem[], reportFor: ReportFor) {
  switch (reportFor.kind) {
    case 'something-else':
      return null
    case 'crash':
      return newest(
        problems,
        ({process, fatal}) => fatal && process === reportFor.process
      )
    case 'still-wont-start': {
      const ofProvider = problems.filter(
        ({provider}) => provider === reportFor.provider
      )

      return (
        newest(ofProvider, ({code}) => code === 'program-wont-start') ??
        newest(
          ofProvider,
          ({process, fatal}) => fatal && process === 'provider-host'
        )
      )
    }

    case 'own-files-unreadable':
      return newest(problems, ({code}) => code === 'own-files-unreadable')
    default:
      throw new Error('Unknown place a Report was asked for.')
  }
}

/**
 * The problem the dialog opens on: the one its entry point is about, else the
 * newest, else Something else.
 */
export function preselected(
  problems: ReportProblem[],
  reportFor: ReportFor
): ReportProblemChoice {
  if (reportFor.kind === 'something-else') return 'none'

  const picked = wanted(problems, reportFor) ?? newestFirst(problems)[0]

  return picked?.fingerprint ?? 'none'
}

/** Why Send is off: a Report with no problem holds only what the user wrote. */
export function sendBlocker({problem, description}: ReportRequest) {
  if (problem === 'none' && description.trim() === '') {
    return 'Write what went wrong to send this report.'
  }

  return null
}

/**
 * Offline, the Report waits to be copied. Otherwise the relay refused it,
 * couldn't be reached or is off, and a GitHub issue is the other way in.
 */
export function notSentOf(reason: NotSentReason) {
  if (reason === 'offline') {
    return {
      words: 'Couldn’t send. Copy the report to send it later.',
      canOpenIssue: false,
    }
  }

  return {
    words: 'Couldn’t send the report. Try again later.',
    canOpenIssue: true,
  }
}
