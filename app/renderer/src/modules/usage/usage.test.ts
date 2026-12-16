import type {Usage, UsageWindow} from '@uz/contract/providers'

import {beforeEach, describe, expect, it, vi} from 'vitest'

import {
  ago,
  atTime,
  countdown,
  freshness,
  fullestWindow,
  levelOf,
  limitNotice,
  limitOnModel,
  percentText,
  providerLimit,
  resetText,
  summary,
  tightestWindow,
  windowName,
} from './usage'

function usageWindow(fields: Partial<UsageWindow> = {}): UsageWindow {
  return {
    id: 'five-hour',
    minutes: 300,
    model: null,
    usedPercent: 0,
    resetsAt: null,
    ...fields,
  }
}

it.each([
  [300, '5-hour'],
  [120, '2-hour'],
  [1440, 'Daily'],
  [10_080, 'Weekly'],
  [43_200, 'Monthly'],
  [44_640, 'Monthly'],
  [4320, '3-day'],
  [null, 'Limit'],
] satisfies [number | null, string][])(
  'names a window of %o minutes "%s"',
  (minutes, name) => {
    expect(windowName(usageWindow({minutes}))).toBe(name)
  }
)

it('names a window that limits one Model after the Model', () => {
  expect(windowName(usageWindow({minutes: 10_080, model: 'Fable'}))).toBe(
    'Fable weekly'
  )
})

const NOW = Date.parse('2026-12-15T12:00:00.000Z')

function usage(windows: UsageWindow[], fields: Partial<Usage> = {}): Usage {
  return {
    windows,
    onCredits: false,
    readable: true,
    updatedAt: new Date(NOW).toISOString(),
    ...fields,
  }
}

const fiveHour = usageWindow({
  id: 'five-hour',
  minutes: 300,
  usedPercent: 40,
})

const weekly = usageWindow({id: 'weekly', minutes: 10_080, usedPercent: 20})

const fable = usageWindow({
  id: 'fable',
  minutes: 10_080,
  model: 'Fable',
  usedPercent: 90,
})

it.each([
  ['Claude Fable 5', 'fable'],
  ['fable', 'fable'],
  ['Opus', 'five-hour'],
  ['Fabled', 'five-hour'],
])(
  'limits %s by its tightest window, counting a per-Model window only for its Model: %s',
  (name, id) => {
    expect(
      tightestWindow(usage([fiveHour, weekly, fable]), name, NOW)?.window.id
    ).toBe(id)
  }
)

it('counts a window whose reset has passed as empty', () => {
  const reset = {...fiveHour, resetsAt: new Date(NOW - 1000).toISOString()}

  expect(tightestWindow(usage([reset, weekly]), 'Opus', NOW)).toEqual({
    window: weekly,
    percent: 20,
  })
  expect(fullestWindow(usage([reset]), NOW)?.percent).toBe(0)
})

it('finds a Provider’s fullest window across every Model', () => {
  expect(fullestWindow(usage([fiveHour, fable]), NOW)?.window.id).toBe('fable')
})

it('finds no window when the Provider reports none', () => {
  expect(tightestWindow(usage([]), 'Opus', NOW)).toBeNull()
  expect(fullestWindow(usage([]), NOW)).toBeNull()
})

function full(fields: Partial<UsageWindow>) {
  return usageWindow({...fields, usedPercent: 100})
}

const inOneHour = new Date(NOW + 60 * 60_000).toISOString()
const inTwoDays = new Date(NOW + 2 * 24 * 60 * 60_000).toISOString()

it('holds a Model’s limit until the latest reset among the full windows that limit it', () => {
  const inThreeHours = new Date(NOW + 3 * 60 * 60_000).toISOString()
  const fullFable = full({...fable, resetsAt: inTwoDays})
  const fullWeekly = full({...weekly, resetsAt: inThreeHours})

  const read = usage([
    full({...fiveHour, resetsAt: inOneHour}),
    fullFable,
    fullWeekly,
  ])

  expect(limitOnModel(read, 'Claude Fable 5', NOW)).toEqual({
    window: fullFable,
    resetsAt: inTwoDays,
  })
  expect(limitOnModel(read, 'Opus', NOW)?.window).toBe(fullWeekly)
})

it('holds a Provider’s limit only on a window that limits every Model', () => {
  const fullFable = full({...fable, resetsAt: inTwoDays})

  expect(providerLimit(usage([fiveHour, fullFable]), NOW)).toBeNull()
  expect(
    providerLimit(
      usage([full({...fiveHour, resetsAt: inOneHour}), fullFable]),
      NOW
    )?.resetsAt
  ).toBe(inOneHour)
})

it.each([
  ['its reset has passed', {resetsAt: new Date(NOW - 1000).toISOString()}, {}],
  ['the Provider gave no reset', {resetsAt: null}, {}],
  ['Replies spend usage credits', {resetsAt: inOneHour}, {onCredits: true}],
] satisfies [string, Partial<UsageWindow>, Partial<Usage>][])(
  'holds no limit on a window once %s',
  (_, fields, usageFields) => {
    const read = usage([full({...fiveHour, ...fields})], usageFields)

    expect(limitOnModel(read, 'Opus', NOW)).toBeNull()
    expect(providerLimit(read, NOW)).toBeNull()
  }
)

it('holds no limit on a window short of full', () => {
  const read = usage([{...fiveHour, usedPercent: 99.9, resetsAt: inOneHour}])

  expect(limitOnModel(read, 'Opus', NOW)).toBeNull()
  expect(providerLimit(read, NOW)).toBeNull()
})

it('holds no limit for a Provider not read yet', () => {
  expect(limitOnModel(null, 'Opus', NOW)).toBeNull()
  expect(providerLimit(null, NOW)).toBeNull()
})

function minutesAgo(minutes: number) {
  return new Date(NOW - minutes * 60_000).toISOString()
}

describe('words, in local time', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'UTC')
  })

  it.each([
    ['2026-12-15T18:20:00Z', '6:20pm'],
    ['2026-12-15T12:05:00Z', '12:05pm'],
    ['2026-12-16T00:05:00Z', 'tomorrow 12:05am'],
    ['2026-12-18T18:20:00Z', 'Fri 6:20pm'],
  ])('says a reset at %s as "%s"', (resetsAt, text) => {
    expect(resetText(resetsAt, NOW)).toBe(text)
  })

  it.each([
    ['2026-12-15T18:20:00Z', 'at 6:20pm'],
    ['2026-12-16T00:05:00Z', 'tomorrow at 12:05am'],
    ['2026-12-18T18:20:00Z', 'Fri at 6:20pm'],
  ])('says a limit lifting at %s as "%s"', (resetsAt, text) => {
    expect(atTime(resetsAt, NOW)).toBe(text)
  })

  it.each([
    [
      fiveHour,
      'Claude’s 5-hour limit is reached. It resets at 2:10pm (in 2 h 10 min). Your draft is kept.',
    ],
    [
      weekly,
      'Claude’s weekly limit is reached. It resets at 2:10pm (in 2 h 10 min). Your draft is kept.',
    ],
    [
      fable,
      'Claude’s Fable weekly limit is reached. It resets at 2:10pm (in 2 h 10 min). Your draft is kept.',
    ],
    [
      usageWindow({minutes: null}),
      'Claude’s limit is reached. It resets at 2:10pm (in 2 h 10 min). Your draft is kept.',
    ],
  ])('says a reached limit on %o as "%s"', (window, text) => {
    const resetsAt = '2026-12-15T14:10:00Z'

    expect(limitNotice('claude', {window, resetsAt}, NOW)).toBe(text)
  })

  it('names the day in local time, not the UTC one', () => {
    vi.stubEnv('TZ', 'Asia/Kolkata')

    expect(resetText('2026-12-15T19:00:00Z', NOW)).toBe('tomorrow 12:30am')
  })

  it.each([
    ['2026-12-15T12:45:00Z', '45 min'],
    ['2026-12-15T14:10:00Z', '2 h 10 min'],
    ['2026-12-15T15:00:00Z', '3 h'],
    ['2026-12-17T11:00:00Z', '47 h'],
    ['2026-12-18T13:00:00Z', '3 days'],
  ])('counts down to a reset at %s as "%s"', (resetsAt, text) => {
    expect(countdown(resetsAt, NOW)).toBe(text)
  })

  it('says a window that is not full as its share, and resets after it', () => {
    expect(
      summary(
        {
          window: {...fiveHour, resetsAt: '2026-12-15T18:20:00Z'},
          percent: 82.4,
        },
        NOW
      )
    ).toBe('82% of 5-hour · resets 6:20pm')
  })

  it('says a full window as reached, with no reset it does not know', () => {
    expect(summary({window: fable, percent: 100}, NOW)).toBe(
      'Fable weekly limit reached'
    )
  })
})

it.each([
  [0, 'just now'],
  [4, '4 min ago'],
  [130, '2 h ago'],
  [3 * 24 * 60, '3 days ago'],
])('says a figure read %o minutes ago was "%s"', (minutes, text) => {
  expect(ago(minutesAgo(minutes), NOW)).toBe(text)
})

it.each([
  [{}, {online: true, refreshFailed: false}, 'Updated 4 min ago'],
  [
    {},
    {online: false, refreshFailed: false},
    'Couldn’t refresh · updated 4 min ago',
  ],
  [
    {},
    {online: true, refreshFailed: true},
    'Couldn’t refresh · updated 4 min ago',
  ],
  [
    {readable: false, windows: [fiveHour]},
    {online: false, refreshFailed: false},
    'From your last Reply, 4 min ago',
  ],
  [
    {readable: false, updatedAt: minutesAgo(30)},
    {online: true, refreshFailed: false},
    'Fills in after your next Reply',
  ],
] satisfies [
  Partial<Usage>,
  {online: boolean; refreshFailed: boolean},
  string,
][])('says how fresh a figure of %o is when %o: "%s"', (fields, why, line) => {
  const read = usage([], {
    updatedAt: minutesAgo(4),
    ...fields,
  })

  expect(freshness(read, why, NOW)).toEqual({line, stale: false})
})

it.each([
  [false, 'Not read yet'],
  [true, 'Couldn’t refresh'],
])(
  'says a Provider with no figures yet, when a Refresh failed is %o: "%s"',
  (refreshFailed, line) => {
    expect(freshness(null, {online: true, refreshFailed}, NOW)).toEqual({
      line,
      stale: false,
    })
  }
)

it('marks a figure stale once it is over 10 minutes old', () => {
  const fresh = {online: true, refreshFailed: false}
  const tenMinutes = usage([], {updatedAt: minutesAgo(10)})
  const older = usage([], {updatedAt: minutesAgo(10 + 1 / 60)})

  expect(freshness(tenMinutes, fresh, NOW).stale).toBe(false)
  expect(freshness(older, fresh, NOW)).toEqual({
    line: 'Updated 10 min ago',
    stale: true,
  })
})

it.each([
  [79.9, 'ok', '80%'],
  [80, 'warn', '80%'],
  [99.6, 'warn', '99%'],
  [100, 'limit', 'Limit reached'],
])('puts %o percent at the %s level, said "%s"', (percent, level, text) => {
  expect(levelOf(percent)).toBe(level)
  expect(percentText(percent)).toBe(text)
})
