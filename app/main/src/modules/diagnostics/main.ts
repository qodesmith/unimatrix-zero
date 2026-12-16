import type {FinishedReply} from '#modules/turns/main'
import type {
  About,
  Crash,
  DescribedError,
  DiagnosticEntry,
  ErrorCode,
} from '@uz/contract/diagnostics'
import type {ProviderId} from '@uz/contract/providers'

import {saving} from '#modules/exports/main'
import {
  DiagnosticEntrySchema,
  ExitReasonSchema,
  describeError,
  renderDiagnostics,
} from '@uz/contract/diagnostics'
import {tellsWhatUserWasDoing} from '@uz/contract/reports'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

import {entriesFile} from './entries'
import {removeMarker, replaceMarker} from './launch-marker'

export {RELOAD_GUARD_MS, watchRendererCrashes} from './renderer-crashes'

interface DiagnosticsOptions {
  folder: string
  about: About
  /** Where main's own code lies, as its stack lines name it. */
  roots: string[]
  now: () => Date
}

export type Diagnostics = ReturnType<typeof startDiagnostics>

/**
 * The app folder as main's stack lines start: a `file://` URL for an ES
 * module, a path otherwise.
 */
export function rootsOf(appFolder: string) {
  return [`${pathToFileURL(appFolder).href}/`, `${appFolder}${path.sep}`]
}

type Recorded = Omit<
  DiagnosticEntry,
  'at' | 'launchedAt' | 'appVersion' | 'lastCommand'
>

/** How long a command still says what the user was doing. */
const LAST_COMMAND_MS = 60_000

const NO_ERROR = {errorClass: null, code: null, causes: [], frames: []}

const TRY_AGAIN = 'Quit Unimatrix Zero, open it again, and try once more.'

const COULDNT_READ = `Diagnostics couldn’t be read. ${TRY_AGAIN}`

const COULDNT_CLEAR = `Diagnostics couldn’t be cleared. ${TRY_AGAIN}`

/** A read or a clear the user asked for fails in words they can act on. */
function asked<T>(run: () => T, failure: string): T {
  try {
    return run()
  } catch (error) {
    throw new Error(failure, {cause: error})
  }
}

/** Diagnostics never stop main: a write that fails goes to stderr. */
function tried<T>(run: () => T, fallback: T): T {
  try {
    return run()
  } catch (error) {
    process.stderr.write(`Diagnostics: ${String(error)}\n`)

    return fallback
  }
}

/** Call as early in the launch as it can run: it marks the launch. */
export function startDiagnostics({
  folder,
  about,
  roots,
  now,
}: DiagnosticsOptions) {
  const store = entriesFile(folder, now)

  tried(() => {
    fs.mkdirSync(folder, {recursive: true})
    store.trim()
  }, undefined)

  const launchedAt = now().toISOString()
  let crash: Crash | null = null

  function append(entry: DiagnosticEntry) {
    tried(() => store.append(DiagnosticEntrySchema.parse(entry)), undefined)
  }

  const unclean = tried(
    () => replaceMarker(folder, {launchedAt, appVersion: about.appVersion}),
    null
  )

  if (unclean) {
    append({
      at: unclean.launchedAt,
      launchedAt: unclean.launchedAt,
      appVersion: unclean.appVersion,
      process: 'main',
      provider: null,
      fatal: true,
      exit: {reason: 'unclean-quit', code: null},
      ...NO_ERROR,
      lastCommand: null,
    })
    crash = {process: 'main'}
  }

  let sent: {type: string; at: number} | null = null

  function lastCommand() {
    if (sent === null || now().getTime() - sent.at > LAST_COMMAND_MS) {
      return null
    }

    return sent.type
  }

  function entries() {
    return asked(() => store.read(), COULDNT_READ)
  }

  function text() {
    return renderDiagnostics(about, entries())
  }

  function record(fields: Recorded) {
    append({
      at: now().toISOString(),
      launchedAt,
      appVersion: about.appVersion,
      ...fields,
      lastCommand: lastCommand(),
    })
  }

  return {
    about,

    /** Every command the window sends, so an entry can say what it was doing. */
    commandSent(type: string) {
      if (tellsWhatUserWasDoing(type)) sent = {type, at: now().getTime()}
    },

    /** The window's last command in the minute before now, if there was one. */
    lastCommand,

    entries,

    /** Main's own error, with our code for it when there is one. */
    recordError(
      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- anything can be thrown; describeError keeps only its class and frames
      error: unknown,
      code: ErrorCode | null = null
    ) {
      record({
        process: 'main',
        provider: null,
        fatal: false,
        exit: null,
        code,
        ...describeError(error, roots),
      })
    },

    recordWindowError(error: DescribedError) {
      record({
        process: 'renderer',
        provider: null,
        fatal: false,
        exit: null,
        code: null,
        ...error,
      })
    },

    replyFinished({
      provider,
      status,
      failure,
    }: Pick<FinishedReply, 'provider' | 'status' | 'failure'>) {
      if (status !== 'failed' || !failure) return

      record({
        process: 'provider-host',
        provider,
        fatal: false,
        exit: null,
        ...NO_ERROR,
        code: failure.code,
      })
    },

    /** The host's own status shows its Band once restarts run out. */
    hostCrashed(provider: ProviderId, code: number) {
      record({
        process: 'provider-host',
        provider,
        fatal: true,
        exit: {reason: 'exited', code},
        ...NO_ERROR,
      })
    },

    rendererCrashed(reason: string, exitCode: number) {
      record({
        process: 'renderer',
        provider: null,
        fatal: true,
        exit: {
          reason: ExitReasonSchema.catch('abnormal-exit').parse(reason),
          code: Number.isInteger(exitCode) ? exitCode : null,
        },
        ...NO_ERROR,
      })
      crash = {process: 'renderer'}
    },

    text,

    /** Reads before `saving`, whose advice fits only a failed write. */
    async save(file: string) {
      const written = text()

      await saving('Diagnostics', async () =>
        fs.promises.writeFile(file, written)
      )
    },

    /** The launch marker stays: it isn't an entry. */
    clear: () => asked(() => store.clear(), COULDNT_CLEAR),

    crash: () => crash,

    dismissCrash() {
      crash = null
    },

    quitCleanly: () => removeMarker(folder),
  }
}
