import type {Query, SDKRateLimitInfo} from '@anthropic-ai/claude-agent-sdk'
import type {z} from 'zod'

import {fromPartial} from '@total-typescript/shoehorn'
import {expect, it} from 'vitest'

import {
  USAGE_READ,
  UsageAnswerSchema,
  askUsage,
  usageOfAnswer,
  usageOfRateLimit,
} from './usage'

/** A Max account's answer, trimmed: the code-named keys are all null. */
const MAX_ANSWER = {
  session: {
    total_cost_usd: 0,
    total_api_duration_ms: 0,
    total_duration_ms: 500,
    total_lines_added: 0,
    total_lines_removed: 0,
    model_usage: {},
  },
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: {
      utilization: 3,
      utilization_precise: 2.1,
      resets_at: '2026-12-16T03:40:00.312412+00:00',
      limit_dollars: null,
      locked_reason: null,
    },
    seven_day: {
      utilization: 54,
      utilization_precise: 53.5,
      resets_at: '2026-12-18T03:00:00.312432+00:00',
      limit_dollars: null,
      locked_reason: null,
    },
    seven_day_oauth_apps: null,
    seven_day_opus: null,
    seven_day_sonnet: null,
    tangelo: null,
    extra_usage: {
      is_enabled: false,
      monthly_limit: null,
      used_credits: null,
      utilization: null,
      currency: null,
      user_disabled: true,
    },
    model_scoped: [
      {
        display_name: 'Fable',
        utilization: 3,
        resets_at: '2026-12-18T03:00:00.312578+00:00',
      },
    ],
  },
  behaviors: null,
}

function usageOfAnswerIn(answer: z.input<typeof UsageAnswerSchema>) {
  return usageOfAnswer(UsageAnswerSchema.parse(answer))
}

it('reads a plan’s windows and each Model’s weekly from the experimental read, in percent with plain reset times', () => {
  expect(usageOfAnswerIn(MAX_ANSWER)).toEqual({
    windows: [
      {
        id: 'five_hour',
        minutes: 300,
        model: null,
        usedPercent: 3,
        resetsAt: '2026-12-16T03:40:00.312Z',
      },
      {
        id: 'seven_day',
        minutes: 10_080,
        model: null,
        usedPercent: 54,
        resetsAt: '2026-12-18T03:00:00.312Z',
      },
      {
        id: 'model:Fable',
        minutes: 10_080,
        model: 'Fable',
        usedPercent: 3,
        resetsAt: '2026-12-18T03:00:00.312Z',
      },
    ],
    partial: false,
    onCredits: false,
    readable: true,
  })
})

it('reads the Opus and Sonnet weeklies when set, skipping a window with no figure', () => {
  const answer = {
    ...MAX_ANSWER,
    rate_limits: {
      five_hour: {utilization: null, resets_at: null},
      seven_day_opus: {utilization: 12, resets_at: null},
      seven_day_sonnet: {utilization: 7, resets_at: null},
    },
  }

  expect(usageOfAnswerIn(answer).windows).toEqual([
    {
      id: 'seven_day_opus',
      minutes: 10_080,
      model: 'Opus',
      usedPercent: 12,
      resetsAt: null,
    },
    {
      id: 'seven_day_sonnet',
      minutes: 10_080,
      model: 'Sonnet',
      usedPercent: 7,
      resetsAt: null,
    },
  ])
})

function answerWith(sevenDay: number, enabled: boolean) {
  return {
    ...MAX_ANSWER,
    rate_limits: {
      seven_day: {utilization: sevenDay, resets_at: null},
      model_scoped: [
        {display_name: 'Fable', utilization: 100, resets_at: null},
      ],
      extra_usage: {is_enabled: enabled},
    },
  }
}

it('is on usage credits only once a plan window is full with credits turned on', () => {
  expect(usageOfAnswerIn(answerWith(100, true)).onCredits).toBe(true)
  expect(usageOfAnswerIn(answerWith(99, true)).onCredits).toBe(false)
  expect(usageOfAnswerIn(answerWith(100, false)).onCredits).toBe(false)
})

it('reads no windows for an account whose plan has no limits', () => {
  const answer = {
    ...MAX_ANSWER,
    rate_limits_available: false,
    rate_limits: null,
  }

  expect(usageOfAnswerIn(answer)).toEqual({
    windows: [],
    partial: false,
    onCredits: false,
    readable: true,
  })
})

it('fails in plain words on an answer that no longer carries the windows where they were', async () => {
  const running = fromPartial<Query>({
    async [USAGE_READ]() {
      return {...MAX_ANSWER, rate_limits: undefined}
    },
  })

  await expect(askUsage(running)).rejects.toThrow(
    'Claude answered in a form this version of the app can’t read. An app update may fix it.'
  )
})

const SEEN: SDKRateLimitInfo = {
  status: 'allowed_warning',
  resetsAt: 1_796_958_000,
  rateLimitType: 'seven_day',
  utilization: 0.79,
  overageStatus: 'rejected',
  overageDisabledReason: 'org_level_disabled',
  isUsingOverage: false,
  surpassedThreshold: 0.75,
}

it('reads both windows a Turn’s rate-limit event carries, of which the types name only one', () => {
  const info = {
    ...SEEN,
    unifiedWindows: {
      five_hour: {utilization: 0.11, resetsAt: 1_796_871_600},
      seven_day: {utilization: 0.79, resetsAt: 1_796_958_000},
    },
  }

  expect(usageOfRateLimit(info, true)).toEqual({
    windows: [
      {
        id: 'five_hour',
        minutes: 300,
        model: null,
        usedPercent: 11,
        resetsAt: '2026-12-10T03:00:00.000Z',
      },
      {
        id: 'seven_day',
        minutes: 10_080,
        model: null,
        usedPercent: 79,
        resetsAt: '2026-12-11T03:00:00.000Z',
      },
    ],
    partial: true,
    onCredits: false,
    readable: true,
  })
})

it('falls back on the one window the event names when it carries no others, and says when Replies spend credits', () => {
  expect(usageOfRateLimit({...SEEN, isUsingOverage: true}, false)).toEqual({
    windows: [
      {
        id: 'seven_day',
        minutes: 10_080,
        model: null,
        usedPercent: 79,
        resetsAt: '2026-12-11T03:00:00.000Z',
      },
    ],
    partial: true,
    onCredits: true,
    readable: false,
  })
  expect(
    usageOfRateLimit({...SEEN, rateLimitType: 'overage'}, true).windows
  ).toEqual([])
})

/** What `claude` 2.1.307 sent for a 429 whose headers name no utilization. */
const REJECTED: SDKRateLimitInfo = {
  status: 'rejected',
  resetsAt: 1_796_871_600,
  rateLimitType: 'five_hour',
  overageStatus: 'rejected',
  isUsingOverage: false,
}

it('reads the window a rejected event names as full until its reset, though the event gives no figure for it', () => {
  expect(usageOfRateLimit(REJECTED, true).windows).toEqual([
    {
      id: 'five_hour',
      minutes: 300,
      model: null,
      usedPercent: 100,
      resetsAt: '2026-12-10T03:00:00.000Z',
    },
  ])
})

it('reads a rejected event with no reset time as sent, since nothing says when the window empties', () => {
  const {resetsAt: _, ...noReset} = REJECTED

  const withFigure = {
    ...noReset,
    unifiedWindows: {five_hour: {utilization: 0.4}},
  }

  expect(usageOfRateLimit(noReset, true).windows).toEqual([])
  expect(usageOfRateLimit(withFigure, true).windows).toEqual([
    {
      id: 'five_hour',
      minutes: 300,
      model: null,
      usedPercent: 40,
      resetsAt: null,
    },
  ])
})

it('reads the window a rejected event names as full over a lower figure, keeping the other window as sent', () => {
  const info = {
    ...REJECTED,
    rateLimitType: 'seven_day' as const,
    resetsAt: 1_796_958_000,
    unifiedWindows: {
      five_hour: {utilization: 0.4, resetsAt: 1_796_871_600},
      seven_day: {utilization: 0.97, resetsAt: 1_796_900_000},
    },
  }

  expect(usageOfRateLimit(info, true).windows).toEqual([
    {
      id: 'five_hour',
      minutes: 300,
      model: null,
      usedPercent: 40,
      resetsAt: '2026-12-10T03:00:00.000Z',
    },
    {
      id: 'seven_day',
      minutes: 10_080,
      model: null,
      usedPercent: 100,
      resetsAt: '2026-12-11T03:00:00.000Z',
    },
  ])
})

it('reads the per-Model weekly a rejected event names as full until its reset, under that Model', () => {
  expect(
    usageOfRateLimit(
      {...REJECTED, rateLimitType: 'seven_day_opus', resetsAt: 1_796_958_000},
      true
    ).windows
  ).toEqual([
    {
      id: 'seven_day_opus',
      minutes: 10_080,
      model: 'Opus',
      usedPercent: 100,
      resetsAt: '2026-12-11T03:00:00.000Z',
    },
  ])
})
