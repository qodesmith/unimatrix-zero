import {ErrorClassSchema, StackFrameSchema} from '#modules/diagnostics/main'
import {z} from 'zod'

/** Main renders the text from its own entries, never text the window sends. */
const DiagnosticsCopyCommand = z.strictObject({
  type: z.literal('diagnostics.copy'),
})

const DiagnosticsExportCommand = z.strictObject({
  type: z.literal('diagnostics.export'),
})

const DiagnosticsClearCommand = z.strictObject({
  type: z.literal('diagnostics.clear'),
})

/** An error the window caught itself, already reduced to a Report's fields. */
const DiagnosticsRecordCommand = z.strictObject({
  type: z.literal('diagnostics.record'),
  errorClass: ErrorClassSchema,
  causes: z.array(ErrorClassSchema).max(10),
  frames: z.array(StackFrameSchema).max(30),
})

/** Forgets the Band, never the entry in Diagnostics. */
const DiagnosticsDismissCrashCommand = z.strictObject({
  type: z.literal('diagnostics.dismiss-crash'),
})

export const DIAGNOSTICS_COMMANDS = [
  DiagnosticsCopyCommand,
  DiagnosticsExportCommand,
  DiagnosticsClearCommand,
  DiagnosticsRecordCommand,
  DiagnosticsDismissCrashCommand,
] as const

const Done = z.strictObject({})

export const DIAGNOSTICS_RESULTS = {
  'diagnostics.copy': Done,
  'diagnostics.export': z.strictObject({saved: z.boolean()}),
  'diagnostics.clear': Done,
  'diagnostics.record': Done,
  'diagnostics.dismiss-crash': Done,
} as const
