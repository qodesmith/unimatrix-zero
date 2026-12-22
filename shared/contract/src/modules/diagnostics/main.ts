/* oxlint-disable no-bitwise -- FNV-1a is defined by its bit operations */
import {ProviderIdSchema} from '#modules/providers/main'
import {RunFailureSchema} from '#modules/turns/main'
import {z} from 'zod'

import {
  NotRecordedSchema,
  ReportSettingsSchema,
  ReportTreeSchema,
} from './report-parts'
import {DescribedErrorSchema, ErrorClassSchema} from './stack'

export type {ReportSettings, ReportTree} from './report-parts'

export {
  NotRecordedSchema,
  ReportSettingsSchema,
  ReportTreeSchema,
} from './report-parts'

export type {DescribedError, ErrorClass, StackFrame} from './stack'

export {
  DescribedErrorSchema,
  ErrorClassSchema,
  StackFrameSchema,
  describeError,
  framesOf,
} from './stack'

export const VersionSchema = z
  .string()
  .max(64)
  .regex(/^\d+\.\d+\.\d+[\w.+-]*$/)

export const FailedProcessSchema = z.enum(['main', 'renderer', 'provider-host'])

export type FailedProcess = z.infer<typeof FailedProcessSchema>

/**
 * Electron's reasons a process is gone, plus `exited` for a Provider host,
 * whose exit gives only a code, and `unclean-quit` for main, found by the
 * launch marker on the next launch.
 */
export const ExitReasonSchema = z.enum([
  'abnormal-exit',
  'killed',
  'crashed',
  'oom',
  'launch-failed',
  'integrity-failure',
  'memory-eviction',
  'exited',
  'unclean-quit',
])

export type ExitReason = z.infer<typeof ExitReasonSchema>

/** Our own error codes: why a Reply failed, or why main couldn't go on. */
export const ErrorCodeSchema = z.enum([
  ...RunFailureSchema.shape.code.options,
  'own-files-unreadable',
])

export type ErrorCode = z.infer<typeof ErrorCodeSchema>

/**
 * A command's `type` from the IPC contract, such as `tree.open`. The reports
 * module checks it against the contract's own list before it leaves the app.
 */
export const CommandNameSchema = z
  .string()
  .max(64)
  .regex(/^[a-z]+(?:-[a-z]+)*(?:\.[a-z]+(?:-[a-z]+)*)+$/)

/**
 * One error in Diagnostics, in the form a Report takes (ADR 0017): versions,
 * enum values, integers and the app's own stack frames, never a message.
 * `at` and `launchedAt` stay on this computer.
 */
export const DiagnosticEntrySchema = z.strictObject({
  at: z.iso.datetime(),
  launchedAt: z.iso.datetime(),
  appVersion: VersionSchema,
  process: FailedProcessSchema,
  provider: ProviderIdSchema.nullable(),
  /** A crash: the process is gone. Everything else never prompts. */
  fatal: z.boolean(),
  exit: z
    .strictObject({
      reason: ExitReasonSchema,
      code: z.number().int().nullable(),
    })
    .nullable(),
  errorClass: ErrorClassSchema.nullable(),
  code: ErrorCodeSchema.nullable(),
  causes: DescribedErrorSchema.shape.causes,
  frames: DescribedErrorSchema.shape.frames,
  /** The window's last command in the minute before, if there was one. */
  lastCommand: CommandNameSchema.nullable(),
  /** From when it happened. An entry an older version wrote has neither. */
  settings: z
    .union([ReportSettingsSchema, NotRecordedSchema])
    .default('not-recorded'),
  /** Recorded only for an error that can name its Tree. */
  tree: z.union([ReportTreeSchema, NotRecordedSchema]).default('not-recorded'),
})

export type DiagnosticEntry = z.infer<typeof DiagnosticEntrySchema>

type FingerprintFields = Pick<
  DiagnosticEntry,
  'process' | 'exit' | 'errorClass' | 'code' | 'frames'
>

/**
 * Stays the same across releases, so it never holds a line or a column: our
 * error code, else the class plus the top frame's module and function, else
 * how the process exited, else the class and the process (ADR 0017).
 */
export function fingerprintKeyOf({
  process,
  exit,
  errorClass,
  code,
  frames,
}: FingerprintFields): string {
  const [top] = frames

  if (code !== null) return code

  if (errorClass !== null && top) {
    return `${errorClass} in ${top.module}#${top.function}`
  }

  if (exit !== null) return `${process} exited: ${exit.reason}`

  return `${errorClass ?? 'Error'} in ${process}`
}

/** FNV-1a, so the app, the window and the relay hash it the same way. */
function hash32(text: string): string {
  let hash = 0x81_1c_9d_c5

  for (const char of new TextEncoder().encode(text)) {
    hash = Math.imul(hash ^ char, 0x01_00_01_93) >>> 0
  }

  return hash.toString(16).padStart(8, '0')
}

export const FingerprintSchema = z.string().regex(/^fp-[\da-f]{8}$/)

export function fingerprintOf(fields: FingerprintFields): string {
  return `fp-${hash32(fingerprintKeyOf(fields))}`
}

const PlatformSchema = z.enum(['darwin', 'win32', 'linux', 'other'])

const ArchSchema = z.enum(['arm64', 'x64', 'other'])

export const AboutSchema = z.strictObject({
  appVersion: VersionSchema,
  electronVersion: VersionSchema,
  platform: PlatformSchema,
  arch: ArchSchema,
})

export type About = z.infer<typeof AboutSchema>

/**
 * Clock times never leave the app: each entry says which launch it came from,
 * oldest first, and how many seconds after that launch.
 */
const ExportedEntrySchema = DiagnosticEntrySchema.omit({
  at: true,
  launchedAt: true,
}).extend({
  launch: z.number().int().positive(),
  secondsSinceLaunch: z.number().int().nonnegative(),
  fingerprint: FingerprintSchema,
})

export const DiagnosticsExportSchema = z.strictObject({
  about: AboutSchema,
  entries: z.array(ExportedEntrySchema),
})

function exported(entry: DiagnosticEntry, launches: string[]) {
  const {at, launchedAt, ...fields} = entry

  return {
    ...fields,
    launch: launches.indexOf(launchedAt) + 1,
    secondsSinceLaunch: Math.max(
      0,
      Math.floor((Date.parse(at) - Date.parse(launchedAt)) / 1000)
    ),
    fingerprint: fingerprintOf(entry),
  }
}

/** The text Copy and Export diagnostics give, oldest entry first. */
export function renderDiagnostics(
  about: About,
  entries: DiagnosticEntry[]
): string {
  const ordered = entries.toSorted((a, b) => a.at.localeCompare(b.at))

  const launches = [
    ...new Set(ordered.map(({launchedAt}) => launchedAt)),
  ].toSorted((a, b) => a.localeCompare(b))

  const rendered = DiagnosticsExportSchema.parse({
    about,
    entries: ordered.map(entry => exported(entry, launches)),
  })

  return `${JSON.stringify(rendered, null, 2)}\n`
}

/** The crash a Band tells the user about until they dismiss it. */
export const CrashSchema = z.strictObject({
  process: FailedProcessSchema.exclude(['provider-host']),
})

export type Crash = z.infer<typeof CrashSchema>
