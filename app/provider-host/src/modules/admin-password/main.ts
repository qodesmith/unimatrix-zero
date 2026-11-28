import type {ApprovalAction} from '@uz/contract/permissions'

import {adminCalls} from '@uz/contract/admin-calls'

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
    adminCalls(action.command).length > 0

  return asks ? {...action, asksAdminPassword: true} : action
}
