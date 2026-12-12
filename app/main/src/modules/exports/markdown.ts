import type {
  ExportFile,
  ExportFiles,
  ExportFormat,
  ExportOptions,
} from '@uz/contract/commands'
import type {ProviderId} from '@uz/contract/providers'
import type {
  ChangedFile,
  Prompt,
  Reply,
  ReplyPart,
  Subagent,
  SubagentRow,
} from '@uz/contract/turns'

import {subagentRows, subagentsPlace} from '@uz/contract/turns'

export interface ExportSource {
  title: string
  date: string
  prompts: Prompt[]
  replies: Reply[]
  modelName: (provider: ProviderId, model: string) => string
  systemPromptText: (id: string) => string | null
}

interface Exchange {
  prompt: Prompt
  reply: Reply | undefined
}

/**
 * A Thread file labels each Turn with a heading; the outline keeps headings for
 * Branches.
 */
type Label = (name: string) => string

function threadLabel(name: string) {
  return `## ${name}`
}

function outlineLabel(name: string) {
  return `**${name}**`
}

const FILE_WORDS_LENGTH = 40
const UNSAFE_IN_NAMES = /[/\\:*?"<>|\p{Cc}]/gu
const NAME_BYTES = 200
const GRAPHEMES = new Intl.Segmenter(undefined, {granularity: 'grapheme'})

const REPLY_GONE = 'That Reply no longer exists.'

const NOTHING_YET = 'This Tree has nothing to export yet. Send a Prompt first.'

function byCreated(a: Prompt, b: Prompt) {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

function escapeHtml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function fileNames(files: ChangedFile[]) {
  return files.map(({path}) => `\`${path}\``).join(', ')
}

function toolLine({toolName, result}: Extract<ReplyPart, {type: 'tool-call'}>) {
  return result?.isError
    ? `🔧 \`${toolName}\` _(failed)_`
    : `🔧 \`${toolName}\``
}

const SUBAGENT_MARKS: Partial<Record<Subagent['status'], string>> = {
  stopped: '_Stopped_',
  failed: '_Failed_',
}

function subagentBlock(
  source: ExportSource,
  reply: Reply,
  {subagent: {model, result, status}, name, started}: SubagentRow
): string {
  const by =
    model === null ? '' : ` · ${source.modelName(reply.provider, model)}`

  return [
    '<details>',
    `<summary>Subagent: ${escapeHtml(name + by)}</summary>`,
    '',
    ...[result?.trim(), SUBAGENT_MARKS[status]].flatMap(text =>
      text ? [text, ''] : []
    ),
    ...started.flatMap(row => [subagentBlock(source, reply, row), '']),
    '</details>',
  ].join('\n')
}

function partBlock(part: ReplyPart) {
  if (part.type === 'tool-call') return [toolLine(part)]

  return part.text.trim() === '' ? [] : [part.text.trim()]
}

function contentBlocks(source: ExportSource, reply: Reply): string[] {
  const place = subagentsPlace(reply.content, reply.subagents)

  const subagents = subagentRows(reply.subagents).map(row =>
    subagentBlock(source, reply, row)
  )

  const parts = reply.content.flatMap((part, at) => [
    ...(at === place?.at ? subagents : []),
    ...(place?.hidden.has(at) ? [] : partBlock(part)),
  ])

  return place?.at === reply.content.length ? [...parts, ...subagents] : parts
}

const STATUS_MARKS: Record<Reply['status'], string | null> = {
  complete: null,
  stopped: '_Stopped_',
  interrupted: '_Interrupted when the app quit_',
  failed: '_Failed_',
  streaming: '_Still writing_',
}

function statusMark({status, failure}: Reply) {
  return status === 'failed' && failure
    ? `_Failed: ${failure.message}_`
    : STATUS_MARKS[status]
}

function promptBlocks({text, attachments, userEdit}: Prompt): string[] {
  return [
    ...(text.trim() === '' ? [] : [text.trim()]),
    ...attachments.map(({name}) => `📎 ${name}`),
    ...(userEdit.length > 0
      ? [`Files you changed: ${fileNames(userEdit)}`]
      : []),
  ]
}

function replyBlocks(source: ExportSource, reply: Reply): string[] {
  const mark = statusMark(reply)

  return [
    ...contentBlocks(source, reply),
    ...(reply.files.length > 0
      ? [`Files changed: ${fileNames(reply.files)}`]
      : []),
    ...(mark === null ? [] : [mark]),
  ]
}

interface ExportContext {
  source: ExportSource
  options: ExportOptions
  label: Label
}

interface WrittenExchange {
  /** A System prompt shown here, then the Prompt, then the Reply. */
  units: string[]
  systemPromptId: string | null
}

function joined(blocks: string[]) {
  return blocks.join('\n\n')
}

function writeExchange(
  {source, options, label}: ExportContext,
  {prompt, reply}: Exchange,
  systemPromptId: string | null
): WrittenExchange {
  const units: string[] = []

  if (
    options.includeSystemPrompt &&
    reply &&
    reply.systemPromptId !== systemPromptId
  ) {
    const text = source.systemPromptText(reply.systemPromptId)?.trim()

    if (text) {
      units.push(joined([label('System prompt'), text.replaceAll(/^/gm, '> ')]))
    }
  }

  units.push(joined([label('You'), ...promptBlocks(prompt)]))

  if (reply) {
    units.push(
      joined([
        label(source.modelName(reply.provider, reply.model)),
        ...replyBlocks(source, reply),
      ])
    )
  }

  return {units, systemPromptId: reply?.systemPromptId ?? systemPromptId}
}

function header({title, date}: ExportSource) {
  return joined([`# ${title}`, `_${date}_`])
}

function asFile(units: string[]) {
  return `${joined(units)}\n`
}

function indexTree(source: ExportSource) {
  const replyOf = new Map(source.replies.map(reply => [reply.promptId, reply]))
  const replyById = new Map(source.replies.map(reply => [reply.id, reply]))
  const promptOf = new Map(source.prompts.map(prompt => [prompt.id, prompt]))
  const sorted = source.prompts.toSorted(byCreated)

  return {
    exchange: (prompt: Prompt): Exchange => ({
      prompt,
      reply: replyOf.get(prompt.id),
    }),
    promptOf,
    replyById,
    children: (replyId: string | null) =>
      sorted.filter(prompt => prompt.parentReplyId === replyId),
  }
}

type TreeIndex = ReturnType<typeof indexTree>

function threadTo(index: TreeIndex, replyId: string) {
  const exchanges: Exchange[] = []
  let reply = index.replyById.get(replyId)

  if (!reply) throw new Error(REPLY_GONE)

  while (reply) {
    const prompt = index.promptOf.get(reply.promptId)

    if (!prompt) break

    exchanges.unshift({prompt, reply})
    reply =
      prompt.parentReplyId === null
        ? undefined
        : index.replyById.get(prompt.parentReplyId)
  }

  return exchanges
}

function threadUnits(
  source: ExportSource,
  options: ExportOptions,
  exchanges: Exchange[]
) {
  const units = [header(source)]
  const writing = {source, options, label: threadLabel}
  let systemPromptId: string | null = null

  for (const exchange of exchanges) {
    const {units: written, systemPromptId: shown} = writeExchange(
      writing,
      exchange,
      systemPromptId
    )

    units.push(...written)
    systemPromptId = shown
  }

  return units
}

/** The part of the outline from one Prompt down to the Fork it reaches, if any. */
export interface OutlineBranch {
  /** As its heading names it, such as `1.2`; null for the root. */
  name: string | null
  units: string[]
  branches: OutlineBranch[]
}

function branchName(parent: string | null, at: number) {
  return parent === null ? String(at + 1) : `${parent}.${at + 1}`
}

function branchHeading(name: string) {
  const depth = name.split('.').length

  return `${'#'.repeat(Math.min(depth + 1, 6))} Branch ${name}`
}

function outlineOf(
  source: ExportSource,
  options: ExportOptions,
  index: TreeIndex
): OutlineBranch {
  const writing = {source, options, label: outlineLabel}

  function branches(
    prompts: Prompt[],
    parent: string | null,
    systemPromptId: string | null
  ) {
    return prompts.map((prompt, at) => {
      const name = branchName(parent, at)
      const branch = from(prompt, name, systemPromptId)
      const [first = '', ...rest] = branch.units

      return {...branch, units: [joined([branchHeading(name), first]), ...rest]}
    })
  }

  function from(
    first: Prompt,
    name: string | null,
    systemPromptId: string | null
  ): OutlineBranch {
    const units: string[] = []
    let prompt = first
    let shown = systemPromptId

    for (;;) {
      const exchange = index.exchange(prompt)
      const written = writeExchange(writing, exchange, shown)

      units.push(...written.units)
      shown = written.systemPromptId

      const below = exchange.reply ? index.children(exchange.reply.id) : []
      const [only] = below

      if (below.length !== 1 || !only) {
        return {name, units, branches: branches(below, name, shown)}
      }

      prompt = only
    }
  }

  const roots = index.children(null)
  const [root] = roots

  const tree =
    roots.length === 1 && root
      ? from(root, null, null)
      : {name: null, units: [], branches: branches(roots, null, null)}

  return {...tree, units: [header(source), ...tree.units]}
}

export function outlineUnits({units, branches}: OutlineBranch): string[] {
  return [...units, ...branches.flatMap(outlineUnits)]
}

function trimEnds(text: string) {
  return text.replaceAll(/^[\s.]+|[\s.]+$/g, '')
}

/** Linux allows 255 bytes a name: room left for ` 2`, `01 - ` and `.md`. */
function withinBytes(text: string) {
  if (Buffer.byteLength(text) <= NAME_BYTES) return text

  let kept = ''
  let bytes = 0

  for (const {segment} of GRAPHEMES.segment(text)) {
    bytes += Buffer.byteLength(segment)

    if (bytes > NAME_BYTES) break

    kept += segment
  }

  const space = kept.lastIndexOf(' ')

  return space > 0 ? kept.slice(0, space) : kept
}

export function safeName(text: string, fallback: string) {
  const cleaned = trimEnds(
    text.replaceAll(UNSAFE_IN_NAMES, '').replaceAll(/\s+/g, ' ')
  )

  const safe = trimEnds(withinBytes(cleaned))

  return safe === '' ? fallback : safe
}

function graphemes(text: string) {
  return Array.from(GRAPHEMES.segment(text), ({segment}) => segment)
}

function firstWords(text: string) {
  let words = ''

  for (const word of text.split(' ')) {
    const longer = words === '' ? word : `${words} ${word}`

    if (words !== '' && graphemes(longer).length > FILE_WORDS_LENGTH) break

    words = longer
  }

  return graphemes(words).slice(0, FILE_WORDS_LENGTH).join('')
}

function leafName({text, attachments}: Prompt) {
  const named = safeName(text, '')

  return named === ''
    ? safeName(attachments[0]?.name ?? '', 'Thread')
    : trimEnds(firstWords(named))
}

function leaves(index: TreeIndex): Exchange[] {
  function walk(prompts: Prompt[]): Exchange[] {
    return prompts.flatMap(prompt => {
      const exchange = index.exchange(prompt)
      const below = exchange.reply ? index.children(exchange.reply.id) : []

      return below.length === 0 ? [exchange] : walk(below)
    })
  }

  return walk(index.children(null))
}

function perThreadFiles(
  source: ExportSource,
  options: ExportOptions,
  index: TreeIndex
): ExportFile[] {
  const ends = leaves(index)
  const width = Math.max(2, String(ends.length).length)

  return ends.map(({prompt, reply}, at) => ({
    name: `${String(at + 1).padStart(width, '0')} - ${leafName(prompt)}.md`,
    markdown: asFile(
      threadUnits(source, options, [
        ...(prompt.parentReplyId === null
          ? []
          : threadTo(index, prompt.parentReplyId)),
        {prompt, reply},
      ])
    ),
  }))
}

export function exportFiles(
  source: ExportSource,
  format: ExportFormat,
  options: ExportOptions
): ExportFiles {
  if (source.prompts.length === 0) throw new Error(NOTHING_YET)

  const name = safeName(source.title, 'Untitled Tree')
  const index = indexTree(source)

  if (format.kind === 'per-thread') {
    return {folder: name, files: perThreadFiles(source, options, index)}
  }

  const markdown = asFile(
    format.kind === 'thread'
      ? threadUnits(source, options, threadTo(index, format.replyId))
      : outlineUnits(outlineOf(source, options, index))
  )

  return {folder: null, files: [{name: `${name}.md`, markdown}]}
}

const WITHOUT_SYSTEM_PROMPT = {includeSystemPrompt: false}

/** The Thread to `replyId` as Markdown units: its header, then each Turn. */
export function threadTurns(source: ExportSource, replyId: string) {
  return threadUnits(
    source,
    WITHOUT_SYSTEM_PROMPT,
    threadTo(indexTree(source), replyId)
  )
}

/** The outline Export cut at Forks, its header first in the root. */
export function outlineTree(source: ExportSource) {
  return outlineOf(source, WITHOUT_SYSTEM_PROMPT, indexTree(source))
}
