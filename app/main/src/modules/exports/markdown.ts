import type {ExportFile, ExportShape} from '@uz/contract/commands'
import type {ProviderId} from '@uz/contract/providers'
import type {
  ChangedFile,
  Prompt,
  Reply,
  ReplyPart,
  Subagent,
} from '@uz/contract/turns'

export interface ExportSource {
  title: string
  date: string
  prompts: Prompt[]
  replies: Reply[]
  modelName: (provider: ProviderId, model: string) => string
  systemPromptText: (id: string) => string | null
}

/** One file, or a folder of them. */
type ExportFiles =
  | {folder: null; files: [ExportFile]}
  | {folder: string; files: ExportFile[]}

export interface ExportOptions {
  includeSystemPrompt: boolean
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

const threadLabel: Label = name => `## ${name}`
const outlineLabel: Label = name => `**${name}**`

const FILE_WORDS_LENGTH = 40
const UNSAFE_IN_NAMES = /[/\\:*?"<>|\p{Cc}]/gu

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

function subagentBlocks(source: ExportSource, reply: Reply): string[] {
  const ids = new Set(reply.subagents.map(({id}) => id))

  const under = (parentId: string | null): string[] =>
    reply.subagents.flatMap((subagent, at) => {
      const parent =
        subagent.parentId !== null && ids.has(subagent.parentId)
          ? subagent.parentId
          : null

      if (parent !== parentId) return []

      const name = subagent.task ?? `Subagent ${at + 1}`
      const model =
        subagent.model === null
          ? ''
          : ` · ${source.modelName(reply.provider, subagent.model)}`
      const result = subagent.result?.trim()
      const mark = SUBAGENT_MARKS[subagent.status]

      return [
        [
          '<details>',
          `<summary>Subagent: ${escapeHtml(name)}${escapeHtml(model)}</summary>`,
          '',
          ...[result, mark].flatMap(text => (text ? [text, ''] : [])),
          ...under(subagent.id).flatMap(block => [block, '']),
          '</details>',
        ].join('\n'),
      ]
    })

  return under(null)
}

/**
 * Subagents sit where the first call that started one was, as the app shows
 * them.
 */
function contentBlocks(source: ExportSource, reply: Reply): string[] {
  const starting = new Set(reply.subagents.map(({toolCallId}) => toolCallId))
  const blocks: string[] = []
  let placed = reply.subagents.length === 0

  for (const part of reply.content) {
    if (part.type === 'text') {
      if (part.text.trim() !== '') blocks.push(part.text.trim())
    } else if (!starting.has(part.toolCallId)) {
      blocks.push(toolLine(part))
    } else if (!placed) {
      blocks.push(...subagentBlocks(source, reply))
      placed = true
    }
  }

  if (!placed) blocks.push(...subagentBlocks(source, reply))

  return blocks
}

function statusMark({status, failure}: Reply) {
  switch (status) {
    case 'stopped':
      return '_Stopped_'
    case 'interrupted':
      return '_Interrupted when the app quit_'
    case 'failed':
      return failure ? `_Failed: ${failure.message}_` : '_Failed_'
    case 'streaming':
      return '_Still writing_'
    case 'complete':
      return null
  }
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

interface Writing {
  source: ExportSource
  options: ExportOptions
  label: Label
}

/** Returns the System prompt in effect after this exchange. */
function writeExchange(
  out: string[],
  {source, options, label}: Writing,
  {prompt, reply}: Exchange,
  systemPromptId: string | null
) {
  if (
    options.includeSystemPrompt &&
    reply &&
    reply.systemPromptId !== systemPromptId
  ) {
    const text = source.systemPromptText(reply.systemPromptId)?.trim()

    if (text) {
      out.push(label('System prompt'), text.replaceAll(/^/gm, '> '))
    }
  }

  out.push(label('You'), ...promptBlocks(prompt))

  if (reply) {
    out.push(
      label(source.modelName(reply.provider, reply.model)),
      ...replyBlocks(source, reply)
    )
  }

  return reply?.systemPromptId ?? systemPromptId
}

function header({title, date}: ExportSource) {
  return [`# ${title}`, `_${date}_`]
}

function asFile(blocks: string[]) {
  return `${blocks.join('\n\n')}\n`
}

function indexTree(source: ExportSource) {
  const replyOf = new Map(source.replies.map(reply => [reply.promptId, reply]))
  const promptOf = new Map(source.prompts.map(prompt => [prompt.id, prompt]))
  const sorted = source.prompts.toSorted(byCreated)

  return {
    exchange: (prompt: Prompt): Exchange => ({
      prompt,
      reply: replyOf.get(prompt.id),
    }),
    promptOf,
    children: (replyId: string | null) =>
      sorted.filter(prompt => prompt.parentReplyId === replyId),
  }
}

type TreeIndex = ReturnType<typeof indexTree>

function threadTo(source: ExportSource, index: TreeIndex, replyId: string) {
  const exchanges: Exchange[] = []
  let reply = source.replies.find(({id}) => id === replyId)

  if (!reply) throw new Error(REPLY_GONE)

  while (reply) {
    const prompt = index.promptOf.get(reply.promptId)

    if (!prompt) break

    exchanges.unshift({prompt, reply})
    const parentId = prompt.parentReplyId
    reply = source.replies.find(({id}) => id === parentId)
  }

  return exchanges
}

function threadMarkdown(
  source: ExportSource,
  options: ExportOptions,
  exchanges: Exchange[]
) {
  const out = header(source)
  const writing = {source, options, label: threadLabel}
  let systemPromptId: string | null = null

  for (const exchange of exchanges) {
    systemPromptId = writeExchange(out, writing, exchange, systemPromptId)
  }

  return asFile(out)
}

/**
 * The whole Tree in one file, depth-first, each Branch a heading under its
 * Fork.
 */
function outlineMarkdown(source: ExportSource, options: ExportOptions) {
  const index = indexTree(source)
  const out = header(source)
  const writing = {source, options, label: outlineLabel}

  const walk = (
    prompts: Prompt[],
    depth: number,
    branch: string,
    systemPromptId: string | null
  ) => {
    const forks = prompts.length > 1

    for (const [at, prompt] of prompts.entries()) {
      const here = forks ? `${branch}${at + 1}.` : branch

      if (forks) {
        out.push(
          `${'#'.repeat(Math.min(depth + 2, 6))} Branch ${here.slice(0, -1)}`
        )
      }

      const exchange = index.exchange(prompt)
      const next = writeExchange(out, writing, exchange, systemPromptId)

      if (exchange.reply) {
        walk(
          index.children(exchange.reply.id),
          forks ? depth + 1 : depth,
          here,
          next
        )
      }
    }
  }

  walk(index.children(null), 0, '', null)

  return asFile(out)
}

/** What's left once a drive's refused characters go, never empty. */
function safeName(text: string, fallback: string) {
  const safe = text
    .replaceAll(UNSAFE_IN_NAMES, '')
    .replaceAll(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')

  return safe === '' ? fallback : safe
}

function firstWords(text: string) {
  let words = ''

  for (const word of text.split(' ')) {
    const longer = words === '' ? word : `${words} ${word}`

    if (words !== '' && longer.length > FILE_WORDS_LENGTH) break

    words = longer
  }

  return words.slice(0, FILE_WORDS_LENGTH)
}

function leafName({text, attachments}: Prompt) {
  const named = safeName(text, '')

  return named === ''
    ? safeName(attachments[0]?.name ?? '', 'Thread')
    : firstWords(named)
}

function leaves(index: TreeIndex): Exchange[] {
  const walk = (prompts: Prompt[]): Exchange[] =>
    prompts.flatMap(prompt => {
      const exchange = index.exchange(prompt)
      const below = exchange.reply ? index.children(exchange.reply.id) : []

      return below.length === 0 ? [exchange] : walk(below)
    })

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
    markdown: threadMarkdown(
      source,
      options,
      reply ? threadTo(source, index, reply.id) : [{prompt, reply}]
    ),
  }))
}

export function exportFiles(
  source: ExportSource,
  shape: ExportShape,
  options: ExportOptions
): ExportFiles {
  if (source.prompts.length === 0) throw new Error(NOTHING_YET)

  const name = safeName(source.title, 'Untitled Tree')
  const index = indexTree(source)

  switch (shape.kind) {
    case 'thread':
      return {
        folder: null,
        files: [
          {
            name: `${name}.md`,
            markdown: threadMarkdown(
              source,
              options,
              threadTo(source, index, shape.replyId)
            ),
          },
        ],
      }
    case 'outline':
      return {
        folder: null,
        files: [
          {name: `${name}.md`, markdown: outlineMarkdown(source, options)},
        ],
      }
    case 'per-thread':
      return {folder: name, files: perThreadFiles(source, options, index)}
  }
}
