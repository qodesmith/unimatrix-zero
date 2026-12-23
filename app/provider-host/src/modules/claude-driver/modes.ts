import type {Options} from '@anthropic-ai/claude-agent-sdk'
import type {PermissionMode} from '@uz/contract/permissions'

interface SandboxedMode {
  permissionMode: Options['permissionMode']
  autoAllowBashIfSandboxed: boolean
  asksToLeave: boolean
}

/**
 * Under Auto the Reviewer decides whether a command leaves the Sandbox, so no
 * ask rule does (ADR 0022).
 */
export const SANDBOXED_MODES = {
  auto: {
    permissionMode: 'auto',
    autoAllowBashIfSandboxed: true,
    asksToLeave: false,
  },
  'auto-accept-edits': {
    permissionMode: 'acceptEdits',
    autoAllowBashIfSandboxed: true,
    asksToLeave: true,
  },
  supervised: {
    permissionMode: 'default',
    autoAllowBashIfSandboxed: false,
    asksToLeave: true,
  },
} as const satisfies Record<
  Exclude<PermissionMode, 'full-access'>,
  SandboxedMode
>
