import type {Unsandboxed} from '#modules/connections/main'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

import {MODE_NAMES} from './modes'

export function usesSandbox(mode: PermissionMode) {
  return mode !== 'full-access'
}

function possessive(found: readonly Unsandboxed[]) {
  return found
    .map(({provider}) => `${PROVIDER_NAMES[provider]}’s`)
    .join(' and ')
}

/** Plain words only: the reason picks the words, and is never named (ADR 0018). */
export function sandboxLine(found: readonly Unsandboxed[]) {
  if (found.length === 0) return null

  const fixable = found.filter(({reason}) => reason === 'update-windows')

  const update =
    fixable.length === 0
      ? ''
      : ` Update Windows, and ${possessive(fixable)} will be.`

  return `On this computer, ${possessive(found)} commands aren’t kept to the Tree’s files and off the internet.${update}`
}

/** Names only the Providers not yet told, once each (ADR 0018). */
export function sandboxNoticeFor(
  mode: PermissionMode,
  found: readonly Unsandboxed[],
  toldFor: readonly ProviderId[]
) {
  if (!usesSandbox(mode)) return null

  const untold = found.filter(({provider}) => !toldFor.includes(provider))
  const line = sandboxLine(untold)

  if (line === null) return null

  return {line, toldFor: [...toldFor, ...untold.map(({provider}) => provider)]}
}

export function stillAsks(mode: PermissionMode) {
  return mode === 'auto'
    ? 'Under Auto, the Reviewer still decides before a command runs.'
    : `Under ${MODE_NAMES[mode]}, you’re still asked before a command runs, unless it only reads.`
}
