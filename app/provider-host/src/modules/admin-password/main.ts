import type {ApprovalAction} from '@uz/contract/permissions'

/**
 * `uz-admin` where a command starts, so `grep uz-admin notes.txt` is left
 * alone.
 */
const ADMIN = /(?:^|[;&|(){}\n])\s*uz-admin\s/u

/**
 * A command that runs `uz-admin` already has a card under Supervised, so that
 * card asks for the password too and the user answers once (ADR 0029). Not on
 * Windows, where UAC asks and the app takes no password.
 */
export function askingForPassword(
  action: ApprovalAction,
  platform: NodeJS.Platform
): ApprovalAction {
  const asks =
    platform !== 'win32' &&
    action.kind === 'command' &&
    ADMIN.test(action.command)

  return asks ? {...action, asksAdminPassword: true} : action
}
