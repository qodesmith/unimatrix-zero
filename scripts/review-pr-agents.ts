import type {ChangedFile} from './review-pr-diff.ts'
import type {Finding, Raised, Verdict} from './review-pr-findings.ts'
import type {Lens} from './review-pr-lenses.ts'
import type {z} from 'zod'

import fs from 'node:fs'
import path from 'node:path'

import {claudeAnswer} from './claude-answer.ts'
import {mapLimited} from './map-limited.ts'
import {Verdicts, answerOf} from './review-pr-findings.ts'
import {savedAnswer} from './review-pr-saved.ts'

const PROMPTS = path.join(import.meta.dirname, 'review-pr')

const LIMIT_MS = 30 * 60 * 1000

const VERIFY_AT_ONCE = 12

const TOOLS = ['Read', 'Grep', 'Glob']

// `--restricted` keeps the file tools inside the working directory and loads
// no hooks or settings, so the PR's own files can't configure the agent.
const READ_ONLY = [
  '--restricted',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--tools',
  TOOLS.join(','),
  '--allowedTools',
  ...TOOLS,
]

// A different model checks the findings, so it doesn't share the blind spots
// of the one that raised them.
const RAISE = ['--model', 'opus', '--effort', 'high']

const VERIFY = ['--model', 'fable', '--effort', 'high']

export interface Desk {
  /** Holds `head/`, `base/`, `change.diff` and `intent.md`. */
  folder: string
  saved: string
  base: string
  head: string
  intent: string
  files: readonly ChangedFile[]
}

export interface Unfinished {
  what: string
  reason: string
}

function promptText(name: string) {
  return fs.readFileSync(path.join(PROMPTS, `${name}.md`), 'utf8')
}

function fileList(files: readonly ChangedFile[]) {
  return files.map(({path: file, ranges, deleted}) => {
    if (deleted) return `- ${file}: deleted`

    const lines = ranges.map(({start, end}) =>
      start === end ? String(start) : `${start}-${end}`
    )

    return `- ${file}: ${lines.length > 0 ? `lines ${lines.join(', ')}` : 'only removes lines'}`
  })
}

async function ask<Answer>(input: {
  desk: Desk
  name: string
  prompt: string
  schema: z.ZodType<Answer>
  model: string[]
}) {
  const {desk, name, prompt, schema, model} = input

  return savedAnswer({
    folder: desk.saved,
    name,
    material: [desk.base, desk.head, desk.intent, prompt, ...model],
    schema,
    ask: async () =>
      claudeAnswer({
        prompt,
        schema,
        flags: [...READ_ONLY, ...model],
        cwd: desk.folder,
        limitMs: LIMIT_MS,
      }),
  })
}

export async function raiseFindings(desk: Desk, lenses: readonly Lens[]) {
  const raised: {lens: Lens; findings: readonly Raised[]}[] = []
  const unfinished: Unfinished[] = []

  await mapLimited(lenses, lenses.length, async lens => {
    const prompt = [
      promptText('shared'),
      promptText(lens),
      '# The changed files, with the lines the PR adds or changes',
      fileList(desk.files).join('\n'),
    ].join('\n\n')

    const outcome = await ask({
      desk,
      name: lens,
      prompt,
      schema: answerOf(lens),
      model: RAISE,
    })

    if (outcome.kind === 'failed') {
      unfinished.push({what: `The ${lens} lens`, reason: outcome.reason})
      console.log(`  ${lens}: didn’t finish (${outcome.reason})`)
    } else {
      raised.push({lens, findings: outcome.answer.findings})
      console.log(`  ${lens}: ${outcome.answer.findings.length} raised`)
    }
  })

  return {
    raised: raised.toSorted(
      (a, b) => lenses.indexOf(a.lens) - lenses.indexOf(b.lens)
    ),
    unfinished,
  }
}

/** Findings on one file share a batch, so a duplicate meets its twin. */
function batches(findings: readonly Finding[]) {
  const byPlace = findings.toSorted(
    (a, b) => a.path.localeCompare(b.path) || a.line - b.line
  )

  return Array.from(
    {length: Math.ceil(byPlace.length / VERIFY_AT_ONCE)},
    (_, index) =>
      byPlace.slice(index * VERIFY_AT_ONCE, (index + 1) * VERIFY_AT_ONCE)
  )
}

export async function verifyFindings(desk: Desk, findings: readonly Finding[]) {
  const verdicts: Verdict[] = []
  const unfinished: Unfinished[] = []

  await mapLimited([...batches(findings).entries()], 3, async batch => {
    const [index, some] = batch

    const outcome = await ask({
      desk,
      name: `verify-${index + 1}`,
      prompt: [
        promptText('verify'),
        '# The findings',
        JSON.stringify(some, null, 2),
      ].join('\n\n'),
      schema: Verdicts,
      model: VERIFY,
    })

    if (outcome.kind === 'failed') {
      unfinished.push({
        what: `The check of ${some.length} findings`,
        reason: outcome.reason,
      })
    } else {
      verdicts.push(...outcome.answer.verdicts)
    }
  })

  return {verdicts, unfinished}
}
