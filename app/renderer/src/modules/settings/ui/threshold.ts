import type {CompactionThresholdRange} from '@uz/contract/settings'

/** The top of the Provider's range saves as unset. */
export function thresholdOf(value: number, range: CompactionThresholdRange) {
  const clamped = Math.min(range.max, Math.max(range.min, Math.round(value)))

  return clamped === range.max ? null : clamped
}

/** Null when the box holds no number, so the saved threshold stays. */
export function typedThreshold(typed: string) {
  const value = Number(typed.replaceAll(/[\s,]/g, ''))

  return typed.trim() !== '' && Number.isFinite(value) ? value : null
}
