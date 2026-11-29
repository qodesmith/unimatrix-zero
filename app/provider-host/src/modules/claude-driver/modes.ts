import type {Options} from '@anthropic-ai/claude-agent-sdk'
import type {PermissionMode} from '@uz/contract/permissions'

interface SandboxedMode {
  permissionMode: Options['permissionMode']
  autoAllowBashIfSandboxed: boolean
  /** The ask rule brings a command's retry outside the Sandbox to a card. */
  asksToLeave: boolean
}

/**
 * Each mode but Full access, as `claude` runs it (ADR 0022). Under Auto the
 * Reviewer decides whether a command leaves the Sandbox, so no ask rule takes
 * that from it, and a command that stays inside runs unweighed
 * (`claude-auto-review`).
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
