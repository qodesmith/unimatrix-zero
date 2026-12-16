import type {RateLimitWindow} from './protocol/v2/RateLimitWindow'

import {z} from 'zod'

const RateLimitWindowSchema = z.looseObject({
  usedPercent: z.number(),
  windowDurationMins: z.number().nullable().catch(null),
  resetsAt: z.number().nullable(),
}) satisfies z.ZodType<RateLimitWindow>

export const RateLimitsSchema = z.looseObject({
  limitId: z.string().nullable().catch(null),
  primary: RateLimitWindowSchema.nullable().catch(null),
  secondary: RateLimitWindowSchema.nullable().catch(null),
  rateLimitReachedType: z.string().nullable().optional().catch(null),
})

export type RateLimits = z.infer<typeof RateLimitsSchema>
