import type {Unsandboxed} from '#modules/connections/main'
import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

import {MODE_NAMES} from './modes'

type SandboxMode = Exclude<PermissionMode, 'full-access'>

export function usesSandbox(mode: PermissionMode): mode is SandboxMode {
  return mode !== 'full-access'
}

function possessive(found: readonly Unsandboxed[]) {
  return found
    .map(({provider}) => `${PROVIDER_NAMES[provider]}’s`)
    .join(' and ')
}

/** What the user can do to bring the Sandbox back, for the reasons they can fix. */
const NEXT_STEPS: Partial<Record<Unsandboxed['reason'], string>> = {
  'update-windows': 'Update Windows',
  'update-to-windows-11': 'Update to Windows 11',
  'drive-out-of-reach': 'Disconnect the network drive or take out the disc',
}

function nextSteps(found: readonly Unsandboxed[]) {
  return Object.entries(NEXT_STEPS).flatMap(([reason, step]) => {
    const fixable = found.filter(unsandboxed => unsandboxed.reason === reason)

    return fixable.length === 0
      ? []
      : [` ${step}, and ${possessive(fixable)} will be.`]
  })
}

/** Plain words only: the reason picks the words, and is never named (ADR 0018). */
export function sandboxLine(found: readonly Unsandboxed[]) {
  if (found.length === 0) return null

  return `On this computer, ${possessive(found)} commands aren’t kept to the Tree’s files and off the internet.${nextSteps(found).join('')}`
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

  return {
    line,
    stillAsks: stillAsks(mode),
    toldFor: [...toldFor, ...untold.map(({provider}) => provider)],
  }
}

/** Says no more than both Providers keep to with the Sandbox off. */
export function stillAsks(mode: SandboxMode) {
  switch (mode) {
    case 'auto':
      return `Under ${MODE_NAMES[mode]}, the Reviewer still decides before a command runs.`
    case 'auto-accept-edits':
      return `Under ${MODE_NAMES[mode]}, you’re still asked before a command runs, unless it only reads or only changes files in the Tree’s folder.`
    case 'supervised':
      return `Under ${MODE_NAMES[mode]}, you’re still asked before a command runs, unless it only reads.`
    default:
      throw new Error('Unknown permission mode.')
  }
}
