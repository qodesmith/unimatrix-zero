import type {ApprovalAction} from '@uz/contract/permissions'

/** `sudo` where a command starts, so `grep sudo notes.txt` is left alone. */
const SUDO = /(?:^|[;&|(){}\n])\s*sudo\s/u

/**
 * On a Mac a `sudo` only runs once let out of the Sandbox, so that card asks
 * for the password too and the user answers once (ADR 0029).
 */
export function askingForPassword(
  action: ApprovalAction,
  platform: NodeJS.Platform
): ApprovalAction {
  const asks =
    platform === 'darwin' &&
    action.kind === 'command' &&
    action.outsideSandbox &&
    SUDO.test(action.command)

  return asks ? {...action, asksAdminPassword: true} : action
}

/**
 * On a Mac the Sandbox refuses to start `sudo`, and the AI may not ask to leave
 * it. So the card for a `sudo` command is the one that lets it out.
 */
export function sudoLeavesSandbox(
  toolName: string,
  input: {command?: string | undefined; dangerouslyDisableSandbox?: unknown},
  platform: NodeJS.Platform
) {
  return (
    platform === 'darwin' &&
    toolName === 'Bash' &&
    !input.dangerouslyDisableSandbox &&
    input.command !== undefined &&
    SUDO.test(input.command)
  )
}

export function leftSandbox<T extends object>(input: T) {
  return {...input, dangerouslyDisableSandbox: true}
}
