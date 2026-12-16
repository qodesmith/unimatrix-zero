import type {Query, SDKRateLimitInfo} from '@anthropic-ai/claude-agent-sdk'
import type {UsageReport, UsageWindow} from '@uz/contract/providers'

import {z} from 'zod'

const FIVE_HOURS = 300

const SEVEN_DAYS = 10_080

function percent(value: number) {
  return Math.min(100, Math.max(0, value))
}

function windowOf(
  id: string,
  minutes: number,
  model: string | null,
  usedPercent: number,
  resetsAt: Date | null
): UsageWindow {
  return {
    id,
    minutes,
    model,
    usedPercent: percent(usedPercent),
    resetsAt:
      resetsAt && !Number.isNaN(resetsAt.getTime())
        ? resetsAt.toISOString()
        : null,
  }
}

// `unifiedWindows` is in no type: it's the only place an event names both windows.
const UnifiedWindowSchema = z
  .looseObject({utilization: z.number(), resetsAt: z.number().nullish()})
  .nullish()
  .catch(null)

const UnifiedWindowsSchema = z
  .looseObject({
    unifiedWindows: z
      .looseObject({
        five_hour: UnifiedWindowSchema,
        seven_day: UnifiedWindowSchema,
      })
      .nullish()
      .catch(null),
  })
  .catch({unifiedWindows: null})

const EVENT_WINDOWS = {five_hour: FIVE_HOURS, seven_day: SEVEN_DAYS} as const

type EventWindow = keyof typeof EVENT_WINDOWS

function isEventWindow(type: string | undefined): type is EventWindow {
  return type === 'five_hour' || type === 'seven_day'
}

function fromEvent(
  id: EventWindow,
  utilization: number,
  resetsAt: number | null | undefined
) {
  return windowOf(
    id,
    EVENT_WINDOWS[id],
    null,
    // A fraction; tenths keep 0.11 from reading as 11.000000000000002.
    Math.round(utilization * 1000) / 10,
    resetsAt === null || resetsAt === undefined
      ? null
      : new Date(resetsAt * 1000)
  )
}

function reportedWindows(info: SDKRateLimitInfo) {
  const {unifiedWindows} = UnifiedWindowsSchema.parse(info)

  if (unifiedWindows) {
    return (['five_hour', 'seven_day'] as const).flatMap(id => {
      const window = unifiedWindows[id]

      return window ? [fromEvent(id, window.utilization, window.resetsAt)] : []
    })
  }

  const {rateLimitType, utilization, resetsAt} = info

  return isEventWindow(rateLimitType) && utilization !== undefined
    ? [fromEvent(rateLimitType, utilization, resetsAt)]
    : []
}

// A refusal often carries no figure for the window it names, and the limit card needs it full.
function eventWindows(info: SDKRateLimitInfo) {
  const windows = reportedWindows(info)
  const {status, rateLimitType, resetsAt} = info

  if (status !== 'rejected' || !isEventWindow(rateLimitType)) return windows

  return [
    ...windows.filter(window => window.id !== rateLimitType),
    fromEvent(rateLimitType, 1, resetsAt),
  ]
}

/** What a Turn's `rate_limit_event` brings. */
export function usageOfRateLimit(
  info: SDKRateLimitInfo,
  readable: boolean
): UsageReport {
  return {
    windows: eventWindows(info),
    partial: true,
    onCredits: info.isUsingOverage === true,
    readable,
  }
}

const AnswerWindowSchema = z
  .looseObject({
    utilization: z.number().nullable(),
    resets_at: z.string().nullable().catch(null),
  })
  .nullish()
  .catch(null)

const ModelScopedSchema = z.looseObject({
  display_name: z.string().min(1),
  utilization: z.number().nullable(),
  resets_at: z.string().nullable().catch(null),
})

// Experimental, so each part is read on its own and a changed one drops out.
export const UsageAnswerSchema = z.looseObject({
  rate_limits: z
    .looseObject({
      five_hour: AnswerWindowSchema,
      seven_day: AnswerWindowSchema,
      seven_day_opus: AnswerWindowSchema,
      seven_day_sonnet: AnswerWindowSchema,
      model_scoped: z
        .array(ModelScopedSchema.nullable().catch(null))
        .optional()
        .catch(undefined),
      extra_usage: z
        .looseObject({is_enabled: z.boolean()})
        .nullish()
        .catch(null),
    })
    .nullable(),
})

type UsageAnswer = z.infer<typeof UsageAnswerSchema>

type RateLimits = NonNullable<UsageAnswer['rate_limits']>

const PLAN_WINDOWS = [
  ['five_hour', FIVE_HOURS, null],
  ['seven_day', SEVEN_DAYS, null],
  ['seven_day_opus', SEVEN_DAYS, 'Opus'],
  ['seven_day_sonnet', SEVEN_DAYS, 'Sonnet'],
] as const

function fromAnswer(
  id: string,
  minutes: number,
  model: string | null,
  window: z.infer<typeof AnswerWindowSchema>
) {
  if (!window || window.utilization === null) return []

  const {utilization, resets_at: resetsAt} = window

  return [
    windowOf(
      id,
      minutes,
      model,
      utilization,
      resetsAt ? new Date(resetsAt) : null
    ),
  ]
}

function answerWindows(limits: RateLimits) {
  return [
    ...PLAN_WINDOWS.flatMap(([id, minutes, model]) =>
      fromAnswer(id, minutes, model, limits[id])
    ),
    ...(limits.model_scoped ?? []).flatMap(scoped =>
      scoped
        ? fromAnswer(
            `model:${scoped.display_name}`,
            SEVEN_DAYS,
            scoped.display_name,
            scoped
          )
        : []
    ),
  ]
}

/** The experimental read's answer, as a full report. */
export function usageOfAnswer({rate_limits: limits}: UsageAnswer): UsageReport {
  const windows = limits ? answerWindows(limits) : []

  return {
    windows,
    partial: false,
    onCredits:
      limits?.extra_usage?.is_enabled === true &&
      windows.some(
        window => window.model === null && window.usedPercent >= 100
      ),
    readable: true,
  }
}

export const USAGE_READ =
  'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET' satisfies keyof Query

/** What a read brought: null once this SDK no longer has the experimental read. */
export type UsageRead = {answer: UsageAnswer} | null

export async function askUsage(running: Query): Promise<UsageRead> {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the SDK types the method as always there, and an upgrade can drop it
  if (typeof running[USAGE_READ] !== 'function') return null

  const parsed = UsageAnswerSchema.safeParse(
    await running[USAGE_READ]({skipBehaviors: true})
  )

  if (!parsed.success) {
    throw new Error(
      'Claude answered in a form this version of the app can’t read. An app update may fix it.'
    )
  }

  return {answer: parsed.data}
}
