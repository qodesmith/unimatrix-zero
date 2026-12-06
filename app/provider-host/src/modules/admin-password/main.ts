import type {ApprovalAction} from '@uz/contract/permissions'

import {adminCalls} from '@uz/contract/admin-calls'

/**
 * A `uz-admin` command already has a card under Supervised, so that card asks
 * for the password too (ADR 0029). On Windows UAC asks instead.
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
