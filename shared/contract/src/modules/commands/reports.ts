import {
  DiagnosticEntrySchema,
  FingerprintSchema,
} from '#modules/diagnostics/main'
import {DESCRIPTION_MAX_LENGTH, cleanDescription} from '#modules/reports/main'
import {z} from 'zod'

import {OpenTreeSchema} from './open-tree'

export const ReportProblemChoiceSchema = z.union([
  FingerprintSchema,
  z.literal('none'),
])

export type ReportProblemChoice = z.infer<typeof ReportProblemChoiceSchema>

const ReportRequestSchema = z.strictObject({
  problem: ReportProblemChoiceSchema,
  /** Main strips control characters and trims it. */
  description: z.string().max(DESCRIPTION_MAX_LENGTH),
  ...OpenTreeSchema.shape,
})

export type ReportRequest = z.infer<typeof ReportRequestSchema>

export function lacksDescription({
  problem,
  description,
}: Pick<ReportRequest, 'problem' | 'description'>) {
  return problem === 'none' && cleanDescription(description) === null
}

const NEEDS_DESCRIPTION = {
  message: 'Describe the problem to send a Report with no error.',
  path: ['description'],
}

/** The newest of each distinct problem in Diagnostics. */
const ReportsProblemsCommand = z.strictObject({
  type: z.literal('reports.problems'),
})

const ReportsPreviewCommand = ReportRequestSchema.extend({
  type: z.literal('reports.preview'),
})

const ReportsSendCommand = ReportRequestSchema.extend({
  type: z.literal('reports.send'),
}).refine(request => !lacksDescription(request), NEEDS_DESCRIPTION)

const ReportsCopyCommand = ReportRequestSchema.extend({
  type: z.literal('reports.copy'),
}).refine(request => !lacksDescription(request), NEEDS_DESCRIPTION)

export const REPORT_COMMANDS = [
  ReportsProblemsCommand,
  ReportsPreviewCommand,
  ReportsSendCommand,
  ReportsCopyCommand,
] as const

const IssueSchema = z.int().positive()

const ReportProblemSchema = DiagnosticEntrySchema.pick({
  at: true,
  process: true,
  provider: true,
  fatal: true,
  errorClass: true,
  code: true,
}).extend({
  fingerprint: FingerprintSchema,
  /** The issue a Report of it from this version went to. */
  reported: IssueSchema.nullable(),
})

export type ReportProblem = z.infer<typeof ReportProblemSchema>

const ReportSendResultSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('sent'),
    issue: IssueSchema,
    /** Null unless the manifest says the issue can be opened. */
    link: z.url({protocol: /^https$/}).nullable(),
  }),
  z.strictObject({status: z.literal('reported-before'), issue: IssueSchema}),
  z.strictObject({
    status: z.literal('not-sent'),
    /**
     * `refused` is the relay's 429 or another refusal, `off` the manifest's
     * kill switch.
     */
    reason: z.enum(['offline', 'unreachable', 'refused', 'off']),
  }),
])

export type ReportSendResult = z.infer<typeof ReportSendResultSchema>

const Done = z.strictObject({})

export const REPORT_RESULTS = {
  'reports.problems': z.strictObject({
    problems: z.array(ReportProblemSchema),
  }),
  'reports.preview': z.strictObject({
    /** Null while a Report with no error has no description. */
    text: z.string().nullable(),
    reported: IssueSchema.nullable(),
  }),
  'reports.send': ReportSendResultSchema,
  'reports.copy': Done,
} as const
