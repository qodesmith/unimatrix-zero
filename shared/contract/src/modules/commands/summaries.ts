import {ModelChoiceSchema} from '#modules/providers/main'
import {SummaryTargetSchema} from '#modules/summaries/main'
import {z} from 'zod'

const summaryOf = {treeId: z.uuid(), target: SummaryTargetSchema}

/** With `model` null, main picks the default for the target. */
const SummaryPlanCommand = z.strictObject({
  type: z.literal('summary.plan'),
  ...summaryOf,
  model: ModelChoiceSchema.nullable(),
})

const SummaryPlanResult = z.strictObject({
  model: ModelChoiceSchema,
  /** Roughly how many tokens the AI reads, every part together. */
  tokens: z.int().nonnegative(),
  parts: z.int().positive(),
  /**
   * True when the AI reads a fork of the Reply's own session; false when it
   * reads the conversation as text, which the re-read note warns of.
   */
  forksSession: z.boolean(),
})

export type SummaryPlan = z.infer<typeof SummaryPlanResult>

/** A Retry starts again under a new `summaryId`. */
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

/** Stops the run if it's still going, and forgets its text. */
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
