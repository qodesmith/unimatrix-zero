import type {UsageLevel} from './usage'

export const TEXT_TONE: Record<UsageLevel, string> = {
  ok: 'text-muted-foreground',
  warn: 'text-warning',
  limit: 'text-destructive',
}

export const FILL_TONE: Record<UsageLevel, string> = {
  ok: 'bg-muted-foreground',
  warn: 'bg-warning',
  limit: 'bg-destructive',
}

export const STROKE_TONE: Record<UsageLevel, string> = {
  ok: 'stroke-muted-foreground',
  warn: 'stroke-warning',
  limit: 'stroke-destructive',
}
