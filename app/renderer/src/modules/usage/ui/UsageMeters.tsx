import type {UsageLevel} from '../usage'

import {cn} from 'cn'

import {FILL_TONE, STROKE_TONE} from '../tones'

const RADIUS = 5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

function shown(percent: number) {
  return Math.min(100, Math.round(percent))
}

interface UsageRingProps {
  percent: number
  label: string
  level: UsageLevel
}

export function UsageRing({percent, label, level}: UsageRingProps) {
  const filled = (shown(percent) / 100) * CIRCUMFERENCE

  return (
    <svg
      role="meter"
      aria-label={label}
      aria-valuenow={shown(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
      viewBox="0 0 14 14"
      className="size-3.5 shrink-0"
    >
      <circle
        cx="7"
        cy="7"
        r={RADIUS}
        fill="none"
        strokeWidth="2.5"
        className="stroke-muted"
      />
      <circle
        cx="7"
        cy="7"
        r={RADIUS}
        fill="none"
        strokeWidth="2.5"
        strokeDasharray={`${filled} ${CIRCUMFERENCE}`}
        transform="rotate(-90 7 7)"
        className={STROKE_TONE[level]}
      />
    </svg>
  )
}

interface UsageBarProps {
  percent: number
  level: UsageLevel
}

export function UsageBar({percent, level}: UsageBarProps) {
  return (
    <div aria-hidden className="h-1 overflow-hidden rounded-full bg-muted">
      <div
        className={cn('h-full', FILL_TONE[level])}
        style={{width: `${shown(percent)}%`}}
      />
    </div>
  )
}
