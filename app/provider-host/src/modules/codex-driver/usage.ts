import type {RateLimits} from './rate-limit-wire'
import type {UsageReport, UsageWindow} from '@uz/contract/providers'

type Window = NonNullable<RateLimits['primary']>

function minutesOf(mins: number | null) {
  return mins !== null && Number.isInteger(mins) && mins > 0 ? mins : null
}

function windowOf(id: string, window: Window): UsageWindow {
  return {
    id,
    minutes: minutesOf(window.windowDurationMins),
    model: null,
    usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
    resetsAt:
      window.resetsAt === null
        ? null
        : new Date(window.resetsAt * 1000).toISOString(),
  }
}

/** Codex names its windows by slot; their length says which limit each is. */
export function usageOf(
  {primary, secondary}: RateLimits,
  partial: boolean
): UsageReport {
  return {
    windows: [
      ...(primary ? [windowOf('primary', primary)] : []),
      ...(secondary ? [windowOf('secondary', secondary)] : []),
    ],
    partial,
    onCredits: false,
    readable: true,
  }
}
