import type {ProviderId, Usage, UsageWindow} from '@uz/contract/providers'

import {PROVIDER_NAMES} from '@uz/contract/providers'

const HOUR = 60
const DAY = 24 * HOUR

function lengthName(minutes: number | null) {
  if (minutes === null) return 'Limit'

  if (minutes < DAY - HOUR / 2) return `${Math.round(minutes / HOUR)}-hour`

  const days = Math.round(minutes / DAY)

  if (days === 1) return 'Daily'

  if (days === 7) return 'Weekly'

  if (days >= 28 && days <= 31) return 'Monthly'

  return `${days}-day`
}

export function windowName({minutes, model}: UsageWindow) {
  const length = lengthName(minutes)

  return model === null ? length : `${model} ${length.toLowerCase()}`
}

export interface WindowReading {
  window: UsageWindow
  percent: number
}

/** Reset times are known, so a window empties on time without a new read. */
function percentAt({usedPercent, resetsAt}: UsageWindow, now: number) {
  return resetsAt !== null && Date.parse(resetsAt) <= now ? 0 : usedPercent
}

function words(name: string) {
  return name.toLowerCase().split(/\s+/u).filter(Boolean)
}

function limits({model}: UsageWindow, modelName: string) {
  if (model === null) return true

  const wanted = words(model)
  const named = words(modelName)

  return named.some((_, start) =>
    wanted.every((word, index) => named[start + index] === word)
  )
}

export function readingsOf(usage: Usage, now: number): WindowReading[] {
  return usage.windows.map(window => ({
    window,
    percent: percentAt(window, now),
  }))
}

function fullest(readings: WindowReading[]) {
  let top: WindowReading | null = null

  for (const reading of readings) {
    if (top === null || reading.percent > top.percent) top = reading
  }

  return top
}

/** Every window that limits every Model, and those that limit just this one. */
export function tightestWindow(usage: Usage, modelName: string, now: number) {
  return fullest(
    readingsOf(usage, now).filter(({window}) => limits(window, modelName))
  )
}

export function fullestWindow(usage: Usage, now: number) {
  return fullest(readingsOf(usage, now))
}

const WARN_AT = 80
const LIMIT_AT = 100
const STALE_AFTER_MS = 10 * 60_000
const MINUTE_MS = 60_000

export type UsageLevel = 'ok' | 'warn' | 'limit'

export function levelOf(percent: number): UsageLevel {
  if (percent >= LIMIT_AT) return 'limit'

  return percent >= WARN_AT ? 'warn' : 'ok'
}

/** On usage credits a full window still lets Replies through, so it warns. */
export function standingOf(usage: Usage, percent: number) {
  const level = levelOf(percent)
  const onCredits = usage.onCredits && level === 'limit'

  return {
    level: onCredits ? 'warn' : level,
    prefix: onCredits ? 'On usage credits · ' : '',
  }
}

/** Never "100%" short of the limit. */
export function percentText(percent: number) {
  return percent >= LIMIT_AT
    ? 'Limit reached'
    : `${Math.min(Math.round(percent), LIMIT_AT - 1)}%`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function clock(date: Date) {
  const hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, '0')

  return `${hours % 12 || 12}:${minutes}${hours < 12 ? 'am' : 'pm'}`
}

function sameDay(a: Date, b: Date) {
  return a.toDateString() === b.toDateString()
}

function dayOf(reset: Date, now: number) {
  const today = new Date(now)
  const tomorrow = new Date(now)

  tomorrow.setDate(today.getDate() + 1)

  if (sameDay(reset, today)) return ''

  return sameDay(reset, tomorrow) ? 'tomorrow' : WEEKDAYS[reset.getDay()]
}

function when(resetsAt: string, now: number, beforeClock: string) {
  const reset = new Date(resetsAt)

  return [dayOf(reset, now), beforeClock, clock(reset)]
    .filter(Boolean)
    .join(' ')
}

export function resetText(resetsAt: string, now: number) {
  return when(resetsAt, now, '')
}

/** "at 12:40pm", "tomorrow at 12:40pm" or "Mon at 12:40pm". */
export function atTime(resetsAt: string, now: number) {
  return when(resetsAt, now, 'at')
}

export function countdown(resetsAt: string, now: number) {
  const minutes = Math.max(
    0,
    Math.round((Date.parse(resetsAt) - now) / MINUTE_MS)
  )

  if (minutes < HOUR) return `${minutes} min`

  if (minutes < 2 * DAY) {
    const rest = minutes % HOUR
    const hours = `${Math.floor(minutes / HOUR)} h`

    return rest === 0 ? hours : `${hours} ${rest} min`
  }

  return `${Math.round(minutes / DAY)} days`
}

export function ago(updatedAt: string, now: number) {
  const minutes = Math.floor((now - Date.parse(updatedAt)) / MINUTE_MS)

  if (minutes < 1) return 'just now'

  if (minutes < HOUR) return `${minutes} min ago`

  if (minutes < DAY) return `${Math.floor(minutes / HOUR)} h ago`

  const days = Math.floor(minutes / DAY)

  return days === 1 ? '1 day ago' : `${days} days ago`
}

/** A reset that has passed, or that the Provider didn't give, says nothing. */
export function resetOf(window: UsageWindow, now: number) {
  const {resetsAt} = window

  return resetsAt !== null && Date.parse(resetsAt) > now ? resetsAt : null
}

function limitName(window: UsageWindow) {
  const {minutes, model} = window

  if (minutes === null && model === null) return null

  return model === null ? lengthName(minutes).toLowerCase() : windowName(window)
}

function phrase(window: UsageWindow) {
  return limitName(window) ?? 'the limit'
}

/** "82% of 5-hour", or "5-hour limit reached". */
export function share({window, percent}: WindowReading) {
  return percent >= LIMIT_AT
    ? `${windowName(window)} limit reached`
    : `${percentText(percent)} of ${phrase(window)}`
}

/** "82% of 5-hour · resets 6:20pm", the way the Input spells it out. */
export function summary(reading: WindowReading, now: number) {
  const reset = resetOf(reading.window, now)

  return reset === null
    ? share(reading)
    : `${share(reading)} · resets ${resetText(reset, now)}`
}

export interface Limit {
  window: UsageWindow
  resetsAt: string
}

/** The Model is usable again only once the last of them resets. */
function latestLimit(
  usage: Usage | null,
  now: number,
  counts: (window: UsageWindow) => boolean
) {
  if (!usage || usage.onCredits) return null

  let latest: Limit | null = null

  for (const window of usage.windows) {
    const resetsAt = resetOf(window, now)

    if (
      resetsAt !== null &&
      counts(window) &&
      percentAt(window, now) >= LIMIT_AT &&
      (latest === null || Date.parse(resetsAt) > Date.parse(latest.resetsAt))
    ) {
      latest = {window, resetsAt}
    }
  }

  return latest
}

export function limitOnModel(
  usage: Usage | null,
  modelName: string,
  now: number
) {
  return latestLimit(usage, now, window => limits(window, modelName))
}

/** Only a window that limits every Model holds the whole Provider. */
export function providerLimit(usage: Usage | null, now: number) {
  return latestLimit(usage, now, ({model}) => model === null)
}

export function limitNotice(provider: ProviderId, limit: Limit, now: number) {
  const name = limitName(limit.window)
  const which = name === null ? '' : `${name} `
  const {resetsAt} = limit

  return `${PROVIDER_NAMES[provider]}’s ${which}limit is reached. It resets ${atTime(resetsAt, now)} (in ${countdown(resetsAt, now)}). Your draft is kept.`
}

interface FreshnessInput {
  online: boolean
  refreshFailed: boolean
}

export function freshness(
  usage: Usage | null,
  {online, refreshFailed}: FreshnessInput,
  now: number
) {
  if (usage === null) {
    return {
      line: refreshFailed ? 'Couldn’t refresh' : 'Not read yet',
      stale: false,
    }
  }

  const age = ago(usage.updatedAt, now)
  const stale = now - Date.parse(usage.updatedAt) > STALE_AFTER_MS

  if (!usage.readable) {
    return usage.windows.length > 0
      ? {line: `From your last Reply, ${age}`, stale}
      : {line: 'Fills in after your next Reply', stale: false}
  }

  if (!online || refreshFailed) {
    return {line: `Couldn’t refresh · updated ${age}`, stale}
  }

  return {line: `Updated ${age}`, stale}
}
