import type {RecordedCrash} from '#modules/diagnostics/main'
import type {Fetch} from './relay'
import type {ReportReader} from './report-tree'
import type {
  OpenTree,
  ReportProblem,
  ReportProblemChoice,
  ReportRequest,
  ReportSendResult,
} from '@uz/contract/commands'
import type {About, Crash, DiagnosticEntry} from '@uz/contract/diagnostics'
import type {Fixed, ReportsChannel} from '@uz/contract/manifest'
import type {ProviderId} from '@uz/contract/providers'
import type {Report, ReportError} from '@uz/contract/reports'
import type {Clipboard} from 'electron'

import {compareVersions} from '@uz/app-bundle'
import {CommandSchema} from '@uz/contract/commands'
import {fingerprintOf} from '@uz/contract/diagnostics'
import {cleanDescription, groupOf} from '@uz/contract/reports'

import {postReport, RELAY_TIMEOUT_MS} from './relay'
import {reportText} from './report-text'
import {sentRecord} from './sent-record'

export type {ReportReader} from './report-tree'

export {createReportReader} from './report-tree'

export interface ReportsDeps {
  entries: () => DiagnosticEntry[]
  about: About
  shellGeneration: number | null
  reader: ReportReader
  vendorVersion: (provider: ProviderId) => string
  channel: ReportsChannel | undefined
  fixed: () => Fixed[]
  fetch: Fetch
  isOnline: () => boolean
  now: () => Date
  newId: () => string
  clipboard: Pick<Clipboard, 'writeText'>
  lastCommand: () => string | null
  sentFile: string
  relayTimeoutMs?: number
}

export type Reports = ReturnType<typeof createReports>

const MOST_LISTED = 10

const COMMAND_NAMES = new Set<string>(
  CommandSchema.options.map(command => command.def.shape.type.value)
)

function knownCommand(name: string | null) {
  return name !== null && COMMAND_NAMES.has(name) ? name : null
}

function newestFirst(entries: DiagnosticEntry[]) {
  return entries.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

function errorOf(entry: DiagnosticEntry): ReportError {
  const {process, fatal, exit, errorClass, code, causes, frames} = entry

  return {
    process,
    fatal,
    exit,
    errorClass,
    code,
    causes,
    frames,
    fingerprint: fingerprintOf(entry),
  }
}

export function createReports(deps: ReportsDeps) {
  const record = sentRecord(deps.sentFile)
  const version = deps.about.appVersion

  let issued: {
    id: string
    problem: ReportProblemChoice
    description: string | null
  } | null = null

  function reportedIssue(fingerprint: string) {
    return record.issueFor(fingerprint, version)
  }

  function problems(): ReportProblem[] {
    const seen = new Set<string>()
    const listed: ReportProblem[] = []

    for (const entry of newestFirst(deps.entries())) {
      const fingerprint = fingerprintOf(entry)

      if (!seen.has(fingerprint) && listed.length < MOST_LISTED) {
        seen.add(fingerprint)
        listed.push({
          at: entry.at,
          process: entry.process,
          provider: entry.provider,
          fatal: entry.fatal,
          errorClass: entry.errorClass,
          code: entry.code,
          fingerprint,
          reported: reportedIssue(fingerprint),
        })
      }
    }

    return listed
  }

  function treeNow({treeId, chatOpen}: OpenTree): Report['tree'] {
    if (treeId === null) return 'none-open'

    return deps.reader.tree(treeId, chatOpen) ?? 'none-open'
  }

  function fromProblem(problem: ReportProblemChoice, openTree: OpenTree) {
    if (problem === 'none') {
      return {
        provider: null,
        lastCommand: deps.lastCommand(),
        error: null,
        settings: deps.reader.settings(),
        tree: treeNow(openTree),
      }
    }

    const entry = newestFirst(deps.entries()).find(
      candidate => fingerprintOf(candidate) === problem
    )

    if (!entry) return null

    return {
      provider: entry.provider,
      lastCommand: entry.lastCommand,
      error: errorOf(entry),
      settings: entry.settings,
      tree: entry.tree,
    }
  }

  function assemble({
    problem,
    description,
    ...openTree
  }: ReportRequest): Report | null {
    const picked = fromProblem(problem, openTree)

    if (picked === null) return null

    const cleaned = cleanDescription(description)

    if (issued?.problem !== problem || issued.description !== cleaned) {
      issued = {id: deps.newId(), problem, description: cleaned}
    }

    const {id} = issued
    const lastCommand = knownCommand(picked.lastCommand)

    return {
      id,
      ...deps.about,
      shellGeneration: deps.shellGeneration,
      provider: picked.provider,
      vendorVersion:
        picked.provider === null ? null : deps.vendorVersion(picked.provider),
      group: groupOf(lastCommand),
      lastCommand,
      error: picked.error,
      description: cleaned,
      settings: picked.settings,
      tree: picked.tree,
    }
  }

  async function sendAssembled(report: Report): Promise<ReportSendResult> {
    const before = report.error && reportedIssue(report.error.fingerprint)

    if (before) return {status: 'reported-before', issue: before}

    if (!deps.isOnline()) return {status: 'not-sent', reason: 'offline'}

    const {channel} = deps

    if (!channel) return {status: 'not-sent', reason: 'off'}

    const outcome = await postReport(
      deps.fetch,
      channel.relay,
      report,
      deps.relayTimeoutMs ?? RELAY_TIMEOUT_MS
    )

    if (outcome.status !== 'filed') {
      return {status: 'not-sent', reason: outcome.status}
    }

    issued = null
    recordSent(outcome.issue, report)

    return {
      status: 'sent',
      issue: outcome.issue,
      link: channel.issuesOpen
        ? `https://github.com/${channel.repo}/issues/${outcome.issue}`
        : null,
    }
  }

  function recordSent(issue: number, {error}: Report) {
    if (error === null) return

    try {
      record.add({
        issue,
        fingerprint: error.fingerprint,
        version,
        at: deps.now().toISOString(),
      })
    } catch (failure) {
      process.stderr.write(`Sent Reports: ${String(failure)}\n`)
    }
  }

  async function copy(request: ReportRequest) {
    const report = assemble(request)

    if (report === null) return null

    await deps.clipboard.writeText(reportText(report))

    return report
  }

  function fixedIn(fingerprint: string) {
    const fix = deps
      .fixed()
      .find(
        fixed =>
          fixed.fingerprints.includes(fingerprint) &&
          compareVersions(fixed.version, version) > 0
      )

    return fix?.version ?? null
  }

  return {
    problems,

    aboutCrash(crash: RecordedCrash | null): Crash | null {
      return (
        crash && {
          process: crash.process,
          reported: reportedIssue(crash.fingerprint),
          fixedIn: fixedIn(crash.fingerprint),
        }
      )
    },

    fixed: () => record.fixedBy(deps.fixed(), version),

    forget: (issues: number[]) => record.forget(issues),

    preview(request: ReportRequest) {
      const report = assemble(request)

      if (report === null) return null

      if (report.error === null) {
        return {
          text: report.description === null ? null : reportText(report),
          reported: null,
        }
      }

      return {
        text: reportText(report),
        reported: reportedIssue(report.error.fingerprint),
      }
    },

    async send(request: ReportRequest) {
      const report = assemble(request)

      return report === null ? null : sendAssembled(report)
    },

    copy,
  }
}
