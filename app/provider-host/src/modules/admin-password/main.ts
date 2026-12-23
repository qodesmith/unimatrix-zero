import type {ApprovalAction} from '@uz/contract/permissions'

import {adminCalls} from '@uz/contract/admin-calls'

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
