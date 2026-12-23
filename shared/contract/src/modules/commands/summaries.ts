import {ModelChoiceSchema} from '#modules/providers/main'
import {SummaryTargetSchema} from '#modules/summaries/main'
import {z} from 'zod'

const summaryOf = {treeId: z.uuid(), target: SummaryTargetSchema}

const SummaryPlanCommand = z.strictObject({
  type: z.literal('summary.plan'),
  ...summaryOf,
  model: ModelChoiceSchema.nullable(),
})

const SummaryPlanResult = z.strictObject({
  model: ModelChoiceSchema,
  tokens: z.int().nonnegative(),
  parts: z.int().positive(),
  forksSession: z.boolean(),
})

export type SummaryPlan = z.infer<typeof SummaryPlanResult>

const SummaryStartCommand = z.strictObject({
  type: z.literal('summary.start'),
  summaryId: z.uuid(),
  ...summaryOf,
  model: ModelChoiceSchema,
})

const SummaryStopCommand = z.strictObject({
  type: z.literal('summary.stop'),
  summaryId: z.uuid(),
})

/** Main writes the text it streamed itself, never text the window sends. */
const SummarySaveCommand = z.strictObject({
  type: z.literal('summary.save'),
  summaryId: z.uuid(),
})

const SummaryCloseCommand = z.strictObject({
  type: z.literal('summary.close'),
  summaryId: z.uuid(),
})

export const SUMMARY_COMMANDS = [
  SummaryPlanCommand,
  SummaryStartCommand,
  SummaryStopCommand,
  SummarySaveCommand,
  SummaryCloseCommand,
] as const

const Done = z.strictObject({})

export const SUMMARY_RESULTS = {
  'summary.plan': SummaryPlanResult,
  'summary.start': Done,
  'summary.stop': Done,
  'summary.save': z.strictObject({saved: z.boolean()}),
  'summary.close': Done,
} as const
