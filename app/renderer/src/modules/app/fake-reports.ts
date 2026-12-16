import type {
  Command,
  CommandOutcome,
  CommandType,
  ReportProblem,
} from '@uz/contract/commands'

import {lacksDescription} from '@uz/contract/commands'

export type ReportCommand = Extract<Command, {type: `reports.${string}`}>

export function isReportCommand(command: Command): command is ReportCommand {
  return command.type.startsWith('reports.')
}

const MINUTE_MS = 60_000

function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * MINUTE_MS).toISOString()
}

/** A crash of the window and a failed Reply, as Diagnostics might hold. */
function problems(): ReportProblem[] {
  return [
    {
      at: minutesAgo(5),
      process: 'renderer',
      provider: null,
      fatal: true,
      errorClass: null,
      code: null,
      fingerprint: 'fp-0a1b2c3d',
      reported: null,
    },
    {
      at: minutesAgo(90),
      process: 'provider-host',
      provider: 'claude',
      fatal: false,
      errorClass: null,
      code: 'connection-lost',
      fingerprint: 'fp-4e5f6a7b',
      reported: null,
    },
  ]
}

/**
 * Like main with the dev manifest, which names no relay yet: every Report is
 * not sent, and only Copy or a GitHub issue are left.
 */
export function fakeReports() {
  return (command: ReportCommand): CommandOutcome<CommandType> => {
    switch (command.type) {
      case 'reports.problems':
        return {ok: true, value: {problems: problems()}}
      case 'reports.preview': {
        const {problem, description} = command
        const none = lacksDescription({problem, description})

        return {
          ok: true,
          value: {
            text: none
              ? null
              : `# A Report about ${problem}\n\n## Description\n\n${description.trim() || 'None.'}\n`,
            reported: null,
          },
        }
      }

      case 'reports.send':
        return {ok: true, value: {status: 'not-sent', reason: 'off'}}
      case 'reports.copy':
      case 'reports.open-issue':
        return {ok: true, value: {}}
      default:
        throw new Error('Unknown reports command.')
    }
  }
}
