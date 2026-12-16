import type {Command, CommandOutcome, CommandType} from '@uz/contract/commands'
import type {AppEvent} from '@uz/contract/events'

export type DiagnosticsCommand = Extract<
  Command,
  {type: `diagnostics.${string}`}
>

export function isDiagnosticsCommand(
  command: Command
): command is DiagnosticsCommand {
  return command.type.startsWith('diagnostics.')
}

export function fakeDiagnostics(publish: (event: AppEvent) => void) {
  return (command: DiagnosticsCommand): CommandOutcome<CommandType> => {
    if (command.type === 'diagnostics.export') {
      return {ok: true, value: {saved: true}}
    }

    if (command.type === 'diagnostics.dismiss-crash') {
      publish({type: 'CRASH_CHANGED', crash: null})
    }

    return {ok: true, value: {}}
  }
}
