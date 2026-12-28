import type {ReportReader} from '#modules/reports/main'
import type {FinishedReply} from '#modules/turns/main'
import type {OpenTree} from '@uz/contract/commands'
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
  describeError,
  DiagnosticEntrySchema,
  ExitReasonSchema,
  fingerprintOf,
  renderDiagnostics,
} from '@uz/contract/diagnostics'
import {tellsWhatUserWasDoing} from '@uz/contract/reports'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

import {entriesFile} from './entries'
import {removeMarker, replaceMarker, writeMarker} from './launch-marker'

export {RELOAD_GUARD_MS, watchRendererCrashes} from './renderer-crashes'

interface DiagnosticsOptions {
  folder: string
  about: About
  roots: string[]
  now: () => Date
}

export interface RecordedCrash {
  process: Crash['process']
  fingerprint: string
}

export type Diagnostics = ReturnType<typeof startDiagnostics>

export function rootsOf(appFolder: string) {
  return [`${pathToFileURL(appFolder).href}/`, `${appFolder}${path.sep}`]
}

type Recorded = Omit<
  DiagnosticEntry,
  'at' | 'launchedAt' | 'appVersion' | 'lastCommand' | 'settings' | 'tree'
>

const NOT_RECORDED = 'not-recorded'

const LAST_COMMAND_MS = 60_000

const NO_ERROR = {errorClass: null, code: null, causes: [], frames: []}

const TRY_AGAIN = 'Quit Unimatrix Zero, open it again, and try once more.'

const COULDNT_READ = `Diagnostics couldn’t be read. ${TRY_AGAIN}`

const COULDNT_CLEAR = `Diagnostics couldn’t be cleared. ${TRY_AGAIN}`

function asked<T>(run: () => T, failure: string): T {
  try {
    return run()
  } catch (error) {
    throw new Error(failure, {cause: error})
  }
}

function tried<T>(run: () => T, fallback: T): T {
  try {
    return run()
  } catch (error) {
    process.stderr.write(`Diagnostics: ${String(error)}\n`)

    return fallback
  }
}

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
  let crash: RecordedCrash | null = null
  let reader: ReportReader | null = null

  function settingsNow(): DiagnosticEntry['settings'] {
    return tried(() => reader?.settings() ?? NOT_RECORDED, NOT_RECORDED)
  }

  function treeNow(
    treeId: string,
    chatOpen: boolean | null
  ): DiagnosticEntry['tree'] {
    return tried(
      () => reader?.tree(treeId, chatOpen) ?? NOT_RECORDED,
      NOT_RECORDED
    )
  }

  function marker() {
    return {
      launchedAt,
      appVersion: about.appVersion,
      settings: settingsNow(),
    }
  }

  function markSettings() {
    tried(() => writeMarker(folder, marker()), undefined)
  }

  function append(entry: DiagnosticEntry) {
    tried(() => store.append(DiagnosticEntrySchema.parse(entry)), undefined)
  }

  const unclean = tried(() => replaceMarker(folder, marker()), null)

  if (unclean) {
    const exit = {reason: 'unclean-quit', code: null} as const

    append({
      at: unclean.launchedAt,
      launchedAt: unclean.launchedAt,
      appVersion: unclean.appVersion,
      process: 'main',
      provider: null,
      fatal: true,
      exit,
      ...NO_ERROR,
      lastCommand: null,
      settings: unclean.settings,
      tree: NOT_RECORDED,
    })
    crash = {
      process: 'main',
      fingerprint: fingerprintOf({process: 'main', exit, ...NO_ERROR}),
    }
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

  function record(
    fields: Recorded,
    tree: DiagnosticEntry['tree'] = NOT_RECORDED
  ) {
    append({
      at: now().toISOString(),
      launchedAt,
      appVersion: about.appVersion,
      ...fields,
      lastCommand: lastCommand(),
      settings: settingsNow(),
      tree,
    })
  }

  return {
    about,

    readFrom(opened: ReportReader) {
      reader = opened
      markSettings()
    },

    settingsSaved: markSettings,

    commandSent(type: string) {
      if (tellsWhatUserWasDoing(type)) sent = {type, at: now().getTime()}
    },

    lastCommand,

    entries,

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

    recordWindowError(error: DescribedError, {treeId, chatOpen}: OpenTree) {
      record(
        {
          process: 'renderer',
          provider: null,
          fatal: false,
          exit: null,
          code: null,
          ...error,
        },
        treeId === null ? NOT_RECORDED : treeNow(treeId, chatOpen)
      )
    },

    replyFinished({
      provider,
      treeId,
      status,
      failure,
    }: Pick<FinishedReply, 'provider' | 'treeId' | 'status' | 'failure'>) {
      if (status !== 'failed' || !failure) return

      record(
        {
          process: 'provider-host',
          provider,
          fatal: false,
          exit: null,
          ...NO_ERROR,
          code: failure.code,
        },
        treeNow(treeId, null)
      )
    },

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
      const exit = {
        reason: ExitReasonSchema.catch('abnormal-exit').parse(reason),
        code: Number.isInteger(exitCode) ? exitCode : null,
      }

      record({
        process: 'renderer',
        provider: null,
        fatal: true,
        exit,
        ...NO_ERROR,
      })
      crash = {
        process: 'renderer',
        fingerprint: fingerprintOf({process: 'renderer', exit, ...NO_ERROR}),
      }
    },

    text,

    async save(file: string) {
      const written = text()

      await saving('Diagnostics', async () =>
        fs.promises.writeFile(file, written)
      )
    },

    clear: () => asked(() => store.clear(), COULDNT_CLEAR),

    crash: () => crash,

    dismissCrash() {
      crash = null
    },

    quitCleanly: () => removeMarker(folder),
  }
}
