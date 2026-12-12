import type {Settings} from '#modules/settings/main'

import {z} from 'zod'

/** `thread`: the root to `replyId`. `tree`: the whole Tree. */
export const SummaryTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('thread'), replyId: z.uuid()}),
  z.strictObject({kind: z.literal('tree')}),
])

export type SummaryTarget = z.infer<typeof SummaryTargetSchema>

export type SummaryKind = SummaryTarget['kind']

export const SUMMARY_PROMPTS: Record<SummaryKind, string> = {
  thread: [
    'Summarize this conversation for the user, who will read the summary outside the chat.',
    'Cover what they asked for, what was decided or found, what was made or changed, and what is still open.',
    'Write plain Markdown, with short headings or bullets where they help.',
    'Answer with the summary alone, with nothing before or after it.',
  ].join(' '),
  tree: [
    'Summarize this conversation Tree for the user, who will read the summary outside the app.',
    'A Tree is one conversation that branches: each Branch goes on from an earlier Reply in a different direction.',
    'Say what the Tree is about, what each Branch tried and where it got to, and how the Branches compare.',
    'Write plain Markdown, with short headings or bullets where they help.',
    'Answer with the summary alone, with nothing before or after it.',
  ].join(' '),
}

const SETTING_OF = {
  thread: 'threadSummaryPrompt',
  tree: 'treeSummaryPrompt',
} as const satisfies Record<SummaryKind, keyof Settings>

export function summaryPromptSetting(kind: SummaryKind) {
  return SETTING_OF[kind]
}

/** A Summary prompt left unset, or reset, is the app's default. */
export function summaryPrompt(settings: Settings, kind: SummaryKind) {
  return settings[SETTING_OF[kind]] ?? SUMMARY_PROMPTS[kind]
}

export const SummaryProgressEvent = z.strictObject({
  type: z.literal('SUMMARY_PROGRESS'),
  summaryId: z.uuid(),
  read: z.int().nonnegative(),
  parts: z.int().positive(),
  /** How many parts are being read right now. */
  atOnce: z.int().nonnegative(),
  /** True once every part is read and the combining pass runs. */
  combining: z.boolean(),
})

export type SummaryProgress = z.infer<typeof SummaryProgressEvent>

/** Only the text the user reads: a split run's parts never stream. */
export const SummaryTextEvent = z.strictObject({
  type: z.literal('SUMMARY_TEXT'),
  summaryId: z.uuid(),
  delta: z.string(),
})

export const SummaryFinishedEvent = z.discriminatedUnion('status', [
  /**
   * `text` is the whole answer, which the panel shows in place of what
   * streamed: a Provider may stream text it then leaves out of its answer.
   */
  z.strictObject({
    type: z.literal('SUMMARY_FINISHED'),
    summaryId: z.uuid(),
    status: z.literal('complete'),
    text: z.string().min(1),
  }),
  /** The text that streamed before the Stop is kept. */
  z.strictObject({
    type: z.literal('SUMMARY_FINISHED'),
    summaryId: z.uuid(),
    status: z.literal('stopped'),
  }),
  /** A failed run keeps no text: the panel drops what streamed. */
  z.strictObject({
    type: z.literal('SUMMARY_FINISHED'),
    summaryId: z.uuid(),
    status: z.literal('failed'),
    message: z.string().min(1),
  }),
])

export type SummaryFinished = z.infer<typeof SummaryFinishedEvent>

export const SUMMARY_EVENTS = [
  SummaryProgressEvent,
  SummaryTextEvent,
  SummaryFinishedEvent,
] as const

export type SummaryEvent =
  | SummaryProgress
  | z.infer<typeof SummaryTextEvent>
  | SummaryFinished
