import {
  DiagnosticEntrySchema,
  FingerprintSchema,
} from '#modules/diagnostics/main'
import {DESCRIPTION_MAX_LENGTH} from '#modules/reports/main'
import {z} from 'zod'

/** A problem from Diagnostics, by its fingerprint, or none at all. */
export const ReportProblemChoiceSchema = z.union([
  FingerprintSchema,
  z.literal('none'),
])

export type ReportProblemChoice = z.infer<typeof ReportProblemChoiceSchema>

/** What the user picked and wrote: main assembles the Report from it. */
const ReportRequestSchema = z.strictObject({
  problem: ReportProblemChoiceSchema,
  /** Main strips control characters and trims it. */
  description: z.string().max(DESCRIPTION_MAX_LENGTH),
})

/** A Report with no problem picked holds only what the user wrote. */
function hasDescription({
  problem,
  description,
}: z.infer<typeof ReportRequestSchema>) {
  return problem !== 'none' || description.trim() !== ''
}

const NEEDS_DESCRIPTION = {
  message: 'Describe the problem to send a Report with no error.',
  path: ['description'],
}

/** The newest of each distinct problem in Diagnostics, for the picker. */
const ReportsProblemsCommand = z.strictObject({
  type: z.literal('reports.problems'),
})

const ReportsPreviewCommand = ReportRequestSchema.extend({
  type: z.literal('reports.preview'),
})

const ReportsSendCommand = ReportRequestSchema.extend({
  type: z.literal('reports.send'),
}).refine(hasDescription, NEEDS_DESCRIPTION)

const ReportsCopyCommand = ReportRequestSchema.extend({
  type: z.literal('reports.copy'),
}).refine(hasDescription, NEEDS_DESCRIPTION)

/** Copies the Report too, since a long one leaves the page's body empty. */
const ReportsOpenIssueCommand = ReportRequestSchema.extend({
  type: z.literal('reports.open-issue'),
}).refine(hasDescription, NEEDS_DESCRIPTION)

export const REPORT_COMMANDS = [
  ReportsProblemsCommand,
  ReportsPreviewCommand,
  ReportsSendCommand,
  ReportsCopyCommand,
  ReportsOpenIssueCommand,
] as const

const IssueSchema = z.int().positive()

export const ReportProblemSchema = DiagnosticEntrySchema.pick({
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

export const ReportSendResultSchema = z.discriminatedUnion('status', [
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
     * kill switch. Offline, only Copy works.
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
    /** The exact text, or null while a Report with no error has no description. */
    text: z.string().nullable(),
    reported: IssueSchema.nullable(),
  }),
  'reports.send': ReportSendResultSchema,
  'reports.copy': Done,
  'reports.open-issue': Done,
} as const
