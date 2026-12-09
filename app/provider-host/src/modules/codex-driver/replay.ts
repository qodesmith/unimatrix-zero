import type {SkippedSetting} from '#modules/test-recordings/main'
import type {McpServerConfig} from '@uz/contract/mcp-servers'

import {SETTINGS_CHECK, machineStandIns} from '#modules/test-recordings/main'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {z} from 'zod'

export const RECORDINGS = path.join(import.meta.dirname, 'recordings')

export const CODEX_HOME_STAND_IN = '/codex-home'

export const TREE_FOLDER_STAND_IN = '/tree-folder'

export const TREES_FOLDER_STAND_IN = '/trees-folder'

export function mcpStandIns({transport}: McpServerConfig) {
  if (transport.type !== 'stdio') return []

  const paths = [transport.command, ...transport.args].filter(word =>
    path.isAbsolute(word)
  )

  return paths.map((real, at): [string, string] => [real, `/mcp-path-${at}`])
}

const THREAD_SETTINGS = ['config', 'sandbox', 'approvalPolicy', 'cwd'] as const

const TURN_SETTINGS = ['sandboxPolicy', 'approvalPolicy', 'cwd'] as const

const SKILL_ROOTS_SETTINGS = ['extraRoots'] as const

export type CodexSetting =
  | (typeof THREAD_SETTINGS)[number]
  | (typeof TURN_SETTINGS)[number]
  | (typeof SKILL_ROOTS_SETTINGS)[number]

export const RecordedMessageSchema = z.looseObject({})

export const RecordedLineSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('start'),
    build: z.string(),
    sandbox: z
      .strictObject({
        otherTrees: z.array(z.string()),
        hiddenFolders: z.array(z.string()),
      })
      .optional(),
  }),
  z.strictObject({kind: z.literal('in'), message: RecordedMessageSchema}),
  z.strictObject({kind: z.literal('out'), message: RecordedMessageSchema}),
  z.strictObject({kind: z.literal('end')}),
])

export type RecordedLine = z.infer<typeof RecordedLineSchema>

export interface FakeCodexOptions {
  exitAt?: string
  exits?: number
  keepRunningOnRefusal?: boolean
  workingCopy?: string
  standIns?: [string, string][]
  skip?: SkippedSetting<CodexSetting>[]
}

const OPTIONS_VARIABLE = 'FAKE_CODEX_OPTIONS'

export function fakeCodexEnv(
  recordings: string[],
  reports: string,
  options: FakeCodexOptions = {}
) {
  return {
    [OPTIONS_VARIABLE]: JSON.stringify({
      recordings,
      reports,
      machine: machineStandIns(),
      ...options,
    }),
  }
}

const NullableStringSchema = z.string().nullable()

export const FakeCodexRunSchema = z.strictObject({
  args: z.array(z.string()),
  home: z.string(),
  cwd: z.string(),
  vendorVariables: z.array(z.string()),
  methods: z.array(z.string()),
  answers: z.array(z.looseObject({id: z.union([z.string(), z.number()])})),
  prompts: z.array(z.string()),
  inputs: z.array(z.array(z.looseObject({type: z.string()}))),
  threadModels: z.array(NullableStringSchema),
  threadConfigs: z.array(z.looseObject({}).nullable()),
  threadInstructions: z.array(NullableStringSchema),
  threadAccess: z.array(z.looseObject({})),
  turnModels: z.array(NullableStringSchema),
  turnAccess: z.array(z.looseObject({})),
  modelLists: z.array(z.looseObject({})),
  resumedFrom: z.array(z.looseObject({type: z.string(), id: z.string()})),
  contexts: z.array(z.array(z.string())),
  injected: z.array(z.looseObject({})),
  reads: z.array(z.string()),
  changed: NullableStringSchema,
  forkedThrough: NullableStringSchema,
  interrupts: z.array(
    z.strictObject({threadId: z.string(), turnId: z.string()})
  ),
  reverted: NullableStringSchema,
  ended: z
    .union([
      z.enum([
        'input-closed',
        'killed',
        'refused',
        'exited',
        'changed-setting',
      ]),
      z.templateLiteral(['unexpected-', z.string()]),
    ])
    .nullable(),
})

// Like `codex`, resumes or forks only a thread with a rollout under `sessions/`, and a revert
// points its new rollout into the old one. Exits on settings the recording didn't see.
const SCRIPT = `
import fs from 'node:fs'
import path from 'node:path'

const options = JSON.parse(process.env.${OPTIONS_VARIABLE})
const reports = options.reports
const run = fs.readdirSync(reports).length
const reportFile = path.join(reports, run + '.json')
const home = process.env.CODEX_HOME
const standIn = ${JSON.stringify(CODEX_HOME_STAND_IN)}
const treeStandIn = ${JSON.stringify(TREE_FOLDER_STAND_IN)}
let workingCopy = null
const vendorVariables = Object.keys(process.env).filter(name => /^(OPENAI|CODEX|ANTHROPIC|CLAUDE)_/i.test(name))
const report = {args: process.argv.slice(2), home, cwd: process.cwd(), vendorVariables, methods: [], answers: [], prompts: [], inputs: [], threadModels: [], threadConfigs: [], threadInstructions: [], threadAccess: [], turnModels: [], turnAccess: [], modelLists: [], resumedFrom: [], contexts: [], injected: [], reads: [], changed: null, forkedThrough: null, interrupts: [], reverted: null, ended: null}

function save() {
  fs.writeFileSync(reportFile, JSON.stringify(report))
}
save()
const recording = options.recordings[run]
const [, ...steps] = fs.readFileSync(recording, 'utf8')
  .split('\\n').filter(Boolean).map(line => JSON.parse(line))

${SETTINGS_CHECK}
const THREAD_SETTINGS = ${JSON.stringify(THREAD_SETTINGS)}
const SETTINGS = {'thread/start': THREAD_SETTINGS, 'thread/resume': THREAD_SETTINGS, 'thread/fork': THREAD_SETTINGS, 'turn/start': ${JSON.stringify(TURN_SETTINGS)}, 'skills/extraRoots/set': ${JSON.stringify(SKILL_ROOTS_SETTINGS)}}
const recordedTree = steps.find(step => step.kind === 'in' && step.message.method in SETTINGS && step.message.params.cwd)?.message.params.cwd
const standIns = [[home, standIn], [options.workingCopy, recordedTree], ...(options.standIns ?? []), ...options.machine]

function rollouts() {
  const sessions = path.join(home, 'sessions')
  if (!fs.existsSync(sessions)) return []
  return fs.readdirSync(sessions, {recursive: true}).filter(file => file.endsWith('.jsonl')).map(file => path.join(sessions, file))
}

function rolloutOf(threadId) {
  const own = rollouts().filter(file => {
    const name = path.basename(file)
    return name.endsWith('-' + threadId + '.jsonl') || name.includes('-' + threadId + '_')
  })
  return own.toSorted((a, b) => path.basename(a) < path.basename(b) ? -1 : 1).at(-1) ?? null
}

function historyOf(file, end = Infinity) {
  const lines = fs.readFileSync(file).subarray(0, end).toString('utf8').split('\\n').filter(Boolean).map(line => JSON.parse(line))
  const base = lines[0]?.history_base
  if (!base) return lines
  const source = rollouts().find(other => path.basename(other) === base.rollout)
  if (!source) throw new Error('missing source rollout')
  if (fs.statSync(source).size < base.end_byte_offset) throw new Error('cutoff byte offset is past the source rollout')
  return [...historyOf(source, base.end_byte_offset), ...lines.slice(1)]
}

function cutBefore(threadId, turnId) {
  const rollout = rolloutOf(threadId)
  if (!rollout) return null
  const bytes = fs.readFileSync(rollout)
  let offset = 0
  for (const line of bytes.toString('utf8').split('\\n')) {
    if (line && JSON.parse(line).id === turnId) break
    offset += Buffer.byteLength(line) + 1
  }
  return {rollout: path.basename(rollout), end_byte_offset: Math.min(offset, bytes.length)}
}

let reverting = null

const ids = new Map()
let at = 0

function exitsHere(method) {
  return method !== undefined && method === options.exitAt && run < (options.exits ?? Infinity)
}

function write(message) {
  if (exitsHere(message.method)) end('exited', 1)
  if ('id' in message && ('result' in message || 'error' in message)) message = {...message, id: ids.get(message.id)}
  let text = JSON.stringify(message).replaceAll(standIn, JSON.stringify(home).slice(1, -1))
  if (workingCopy) {
    for (const recorded of new Set([treeStandIn, recordedTree])) {
      if (recorded) text = text.replaceAll(recorded, JSON.stringify(workingCopy).slice(1, -1))
    }
  }
  message = JSON.parse(text)
  const thread = message.result?.thread
  if (thread?.path && !fs.existsSync(thread.path)) {
    fs.mkdirSync(path.dirname(thread.path), {recursive: true})
    fs.writeFileSync(thread.path, JSON.stringify({type: 'session_meta', id: thread.id, ...(reverting && {history_base: reverting})}) + '\\n')
  }
  if ('id' in message) reverting = null
  // A Subagent's thread has a rollout no request named.
  if (message.method === 'turn/completed') {
    const rollout = rolloutOf(message.params.threadId)
    if (rollout) fs.appendFileSync(rollout, JSON.stringify({type: 'turn', id: message.params.turn.id}) + '\\n')
  }
  unsent += text + '\\n'
}

// One write per answer, as a busy pipe can hand the driver every line at once.
let unsent = ''

function send() {
  if (unsent) process.stdout.write(unsent)
  unsent = ''
}

function answer() {
  while (steps[at]?.kind === 'out') write(steps[at++].message)
  send()
}

function end(how, code) {
  send()
  report.ended = how
  save()
  process.exit(code)
}

function expected(message) {
  const step = steps[at]
  if (step?.kind !== 'in' || step.message.method !== message.method) {
    process.stderr.write('The recording did not expect ' + message.method + '\\n')
    end('unexpected-' + message.method, 3)
  }
  at += 1
  return step.message
}

process.on('SIGTERM', () => end('killed', 143))

process.stdin.setEncoding('utf8')
let buffer = ''
process.stdin.on('data', chunk => {
  buffer += chunk
  for (let newline = buffer.indexOf('\\n'); newline >= 0; newline = buffer.indexOf('\\n')) {
    const message = JSON.parse(buffer.slice(0, newline))
    buffer = buffer.slice(newline + 1)
    if (message.method === undefined) {
      report.answers.push(message)
      expected(message)
      save()
      answer()
      continue
    }
    report.methods.push(message.method)
    if (['thread/start', 'thread/resume', 'thread/fork', 'turn/start'].includes(message.method)) workingCopy = message.params.cwd ?? workingCopy
    if (exitsHere(message.method)) end('exited', 1)
    if (message.method === 'thread/resume' || message.method === 'thread/fork') {
      const rollout = rolloutOf(message.params.threadId)
      let refusal = rollout ? null : 'no rollout found for thread id ' + message.params.threadId
      try {
        if (rollout) report.resumedFrom = historyOf(rollout)
      } catch (error) {
        refusal = error.message
      }
      if (refusal) {
        process.stdout.write(JSON.stringify({id: message.id, error: {code: -32600, message: refusal}}) + '\\n')
        if (!options.keepRunningOnRefusal) end('refused', 1)
        save()
        continue
      }
      if (message.method === 'thread/fork') report.forkedThrough = message.params.lastTurnId
    }
    if (message.method === 'thread/start' || message.method === 'thread/fork' || message.method === 'thread/resume') {
      report.threadModels.push(message.params.model ?? null)
      // Off-rules name the recording machine's own Skills; the settings check still compares them.
      const {'skills.config': _skillRules, ...config} = message.params.config ?? {}
      report.threadConfigs.push(message.params.config ? config : null)
      report.threadInstructions.push(message.params.developerInstructions ?? null)
      const {cwd, sandbox, approvalPolicy, approvalsReviewer} = message.params
      report.threadAccess.push({cwd, sandbox, approvalPolicy, approvalsReviewer})
    }
    if (message.method === 'turn/start') {
      report.prompts.push(message.params.input.find(item => item.type === 'text')?.text ?? '')
      report.inputs.push(message.params.input)
      report.turnModels.push(message.params.model)
      const {cwd, sandboxPolicy, approvalPolicy, approvalsReviewer} = message.params
      report.turnAccess.push({cwd, sandboxPolicy, approvalPolicy, approvalsReviewer})
      const rollout = rolloutOf(message.params.threadId)
      report.contexts.push(rollout ? historyOf(rollout).map(line => line.id) : [])
    }
    if (message.method === 'model/list') report.modelLists.push(message.params)
    if (message.method === 'thread/inject_items') report.injected.push(...message.params.items)
    if (message.method === 'thread/read') report.reads.push(message.params.threadId)
    if (message.method === 'turn/interrupt') {
      report.interrupts.push({threadId: message.params.threadId, turnId: message.params.turnId})
    }
    if (message.method === 'thread/revert') {
      report.reverted = message.params.beforeTurnId
      reverting = cutBefore(message.params.threadId, message.params.beforeTurnId)
    }
    const recorded = expected(message)
    const changed = message.method in SETTINGS ? changedSetting(message.method, SETTINGS[message.method], recorded.params, withStandIns(message.params, standIns), (options.skip ?? []).filter(skip => skip.run === undefined || skip.run === run)) : null
    if (changed) {
      report.changed = changed
      end('changed-setting', 3)
    }
    if ('id' in message) ids.set(recorded.id, message.id)
    save()
    answer()
  }
})
process.stdin.on('end', () => {
  if (steps[at]?.kind !== 'end') end('unexpected-end', 3)
  at += 1
  answer()
  end('input-closed', 0)
})
`

export async function replayCodex() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'uz-replay-codex-'))
  const program = path.join(folder, 'codex.mjs')
  await fs.writeFile(program, SCRIPT)

  return {
    program,
    cleanUp: async () => fs.rm(folder, {recursive: true, force: true}),
  }
}
