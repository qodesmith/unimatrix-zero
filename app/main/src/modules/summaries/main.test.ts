import type {ExportSource} from '#modules/exports/main'
import type {OneShotAsk, OneShotRun} from '#modules/provider-hosts/main'
import type {SummariesDeps} from './main'
import type {AppEvent} from '@uz/contract/events'
import type {ModelChoice, ProviderId} from '@uz/contract/providers'
import type {SummaryTarget} from '@uz/contract/summaries'
import type {Prompt, Reply} from '@uz/contract/turns'

import {fromPartial} from '@total-typescript/shoehorn'
import {DEFAULT_SETTINGS} from '@uz/contract/settings'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, test} from 'vitest'

import {createSummaries} from './main'

const TREE = '00000000-0000-4000-8000-000000000000'
const SUMMARY = '00000000-0000-4000-8000-00000000aaaa'

const OPUS = {provider: 'claude', model: 'claude-opus-5'} as const
const GPT = {provider: 'chatgpt', model: 'gpt-5'} as const

function id(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

function said(marker: string, size: number) {
  return Array.from({length: size}, () => marker).join(' ')
}

function prompt(n: number, parent: number | null, size = 5): Prompt {
  return fromPartial({
    id: id(n),
    treeId: TREE,
    parentReplyId: parent === null ? null : id(parent),
    text: said(`T${n}`, size),
    attachments: [],
    userEdit: [],
    createdAt: `2026-12-01T10:00:${String(n).padStart(2, '0')}.000Z`,
  })
}

function reply(n: number, promptN: number, size = 5): Reply {
  return fromPartial({
    id: id(n),
    treeId: TREE,
    promptId: id(promptN),
    ...OPUS,
    systemPromptId: TREE,
    status: 'complete',
    content: [{type: 'text', text: said(`T${n}`, size)}],
    contextSize: 48_000,
    subagents: [],
    files: [],
  })
}

/**
 * T1 → T2 forks into four Branches: Branch 1 (T3 → T4) is too big to read
 * whole and forks again into 1.1 (T11 → T12) and 1.2 (T13 → T14); Branches 2,
 * 3 and 4 (T5, T7, T9) are small.
 */
const tree: Pick<ExportSource, 'prompts' | 'replies'> = {
  prompts: [
    prompt(1, null, 3),
    prompt(3, 2),
    prompt(5, 2),
    prompt(7, 2),
    prompt(9, 2),
    prompt(11, 4),
    prompt(13, 4),
  ],
  replies: [
    reply(2, 1, 3),
    reply(4, 3, 100),
    reply(6, 5),
    reply(8, 7),
    reply(10, 9),
    reply(12, 11),
    reply(14, 13),
  ],
}

const FORK = {sessionId: 's-1', messageId: 'm-14', subagentIds: ['a1']}

interface Asked {
  provider: ProviderId
  ask: OneShotAsk
  run: OneShotRun
  settled: boolean
  answer: (text: string, deltas?: string[]) => void
  fail: (message: string) => void
}

let asked: Asked[]
let published: AppEvent[]
let picked: string | null
let dir: string
let deps: SummariesDeps
let contextWindow: number | null

async function runOneShot(
  provider: ProviderId,
  ask: OneShotAsk,
  run: OneShotRun = {}
) {
  const {promise, resolve, reject} = Promise.withResolvers<string>()

  const entry: Asked = {
    provider,
    ask,
    run,
    settled: false,
    answer: (text, deltas = []) => {
      for (const delta of deltas) run.onText?.(delta)

      entry.settled = true
      resolve(text)
    },
    fail: message => {
      entry.settled = true
      reject(new Error(message))
    },
  }

  run.signal?.addEventListener('abort', () => {
    entry.settled = true
    reject(new Error('The one-shot was stopped.'))
  })
  asked.push(entry)

  return promise
}

function createSummariesForTest() {
  return createSummaries(deps)
}

beforeEach(() => {
  asked = []
  published = []
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-summaries-'))
  picked = path.join(dir, 'summary.md')
  contextWindow = 200

  deps = {
    exports: {
      source: async treeId =>
        treeId === TREE
          ? {
              title: 'Lisbon trip',
              date: 'December 1, 2026',
              ...tree,
              modelName: (_provider, model) =>
                model === OPUS.model ? 'Claude Opus 5' : model,
              systemPromptText: () => 'Talk like a pirate.',
            }
          : null,
    },
    turns: {
      lastModel: () => GPT,
      contextWindow: () => contextWindow,
      summaryFork: () => FORK,
    },
    listedModels: provider =>
      provider === 'claude'
        ? [
            {
              id: 'opus',
              name: 'Claude Opus 5',
              isDefault: true,
              resolvesTo: OPUS.model,
              needsAppUpdate: false,
            },
          ]
        : [],
    settings: {
      read: () => ({
        ...DEFAULT_SETTINGS,
        threadSummaryPrompt: 'Sum up this Thread.',
        treeSummaryPrompt: 'Sum up this Tree.',
      }),
    },
    hosts: {ready: () => true, runOneShot},
    vendorProgramFor: () => ({program: null, configDir: '/claude'}),
    publish: event => published.push(event),
    desktop: {pickSaveFile: async () => picked},
    now: () => new Date('2026-12-12T12:00:00.000Z'),
  }
})

afterEach(() => {
  fs.rmSync(dir, {recursive: true, force: true})
})

function markersIn(text: string) {
  return [...new Set(text.match(/\bT\d+\b/g))]
}

function first(markers: string[]) {
  return markers[0] ?? 'none'
}

/** Each running piece, by the first Turn it reads. */
function reading() {
  return asked
    .filter(({settled}) => !settled)
    .map(({ask}) => first(markersIn(ask.prompt)))
}

function askedFor(marker: string) {
  const found = asked.find(
    ({ask, settled}) => !settled && first(markersIn(ask.prompt)) === marker
  )

  if (!found) throw new Error(`Nothing reads ${marker}`)

  return found
}

function progress() {
  return published.flatMap(event =>
    event.type === 'SUMMARY_PROGRESS'
      ? [[event.read, event.parts, event.atOnce, event.combining]]
      : []
  )
}

function streamed() {
  return published
    .flatMap(event => (event.type === 'SUMMARY_TEXT' ? [event.delta] : []))
    .join('')
}

function finished() {
  return published.filter(event => event.type === 'SUMMARY_FINISHED')
}

async function started(target: SummaryTarget, model: ModelChoice) {
  const summaries = createSummariesForTest()
  await summaries.start({summaryId: SUMMARY, treeId: TREE, target, model})

  return summaries
}

const THREAD: SummaryTarget = {kind: 'thread', replyId: id(14)}
const TREE_TARGET: SummaryTarget = {kind: 'tree'}

describe('a Tree too big for one part', () => {
  test('reads at most three parts at once, only at one depth, each with its parent’s summary, then combines them in Tree order and streams only that', async () => {
    await started(TREE_TARGET, GPT)

    await expect.poll(reading).toEqual(['T1'])
    askedFor('T1').answer('Root summary')
    await expect.poll(reading).toEqual(['T3', 'T5', 'T7'])
    expect(asked.slice(1).map(({ask}) => ask.prompt)).toEqual([
      expect.stringContaining('Root summary'),
      expect.stringContaining('Root summary'),
      expect.stringContaining('Root summary'),
    ])

    askedFor('T3').answer('Branch 1 summary')
    await expect.poll(reading).toEqual(['T5', 'T7', 'T9'])

    askedFor('T5').answer('Branch 2 summary')
    askedFor('T7').answer('Branch 3 summary')
    askedFor('T9').answer('Branch 4 summary')
    await expect.poll(reading).toEqual(['T11', 'T13'])
    expect(askedFor('T11').ask.prompt).toContain('Branch 1 summary')

    askedFor('T11').answer('Branch 1.1 summary')
    askedFor('T13').answer('Branch 1.2 summary')
    await expect.poll(() => asked).toHaveLength(8)

    const combining = asked.at(-1)

    const order = [
      'Root summary',
      'Branch 1 summary',
      'Branch 1.1 summary',
      'Branch 1.2 summary',
      'Branch 2 summary',
    ].map(text => combining?.ask.prompt.indexOf(text) ?? -1)

    expect(order.every((at, n) => at > (order[n - 1] ?? -1))).toBe(true)
    expect(combining?.ask.prompt).toMatch(/Sum up this Tree\.$/)
    expect(asked.slice(0, 7).every(({run}) => run.onText === undefined)).toBe(
      true
    )

    combining?.answer('The whole Tree.', ['The whole ', 'Tree.'])

    await expect.poll(finished).toEqual([
      {
        type: 'SUMMARY_FINISHED',
        summaryId: SUMMARY,
        status: 'complete',
        text: 'The whole Tree.',
      },
    ])
    expect(streamed()).toBe('The whole Tree.')
    expect(progress()).toEqual([
      [0, 7, 1, false],
      [1, 7, 3, false],
      [2, 7, 3, false],
      [3, 7, 2, false],
      [4, 7, 1, false],
      [5, 7, 2, false],
      [6, 7, 1, false],
      [7, 7, 0, true],
    ])
  })

  test('that fails in one part stops the others, says what went wrong, and can’t be saved', async () => {
    const summaries = await started(TREE_TARGET, GPT)

    await expect.poll(reading).toEqual(['T1'])
    askedFor('T1').answer('Root summary')
    await expect.poll(reading).toEqual(['T3', 'T5', 'T7'])

    askedFor('T5').fail('Rate limited.')

    await expect.poll(finished).toEqual([
      {
        type: 'SUMMARY_FINISHED',
        summaryId: SUMMARY,
        status: 'failed',
        message:
          'The Summary couldn’t be written: Rate limited. Try again, or pick another Model.',
      },
    ])
    expect(reading()).toEqual([])
    expect(asked.slice(1).every(({run}) => run.signal?.aborted)).toBe(true)
    await expect(summaries.save(SUMMARY)).rejects.toThrow(
      'Only a finished Summary can be saved.'
    )
  })
  test('with a part the AI answers with no text fails, saying so, and never combines', async () => {
    await started(TREE_TARGET, GPT)

    await expect.poll(reading).toEqual(['T1'])
    askedFor('T1').answer(' \n')

    await expect.poll(finished).toEqual([
      {
        type: 'SUMMARY_FINISHED',
        summaryId: SUMMARY,
        status: 'failed',
        message:
          'The Summary couldn’t be written: The AI answered with no text. Try again, or pick another Model.',
      },
    ])
    expect(asked).toHaveLength(1)
  })
})

describe('a Summary in one part', () => {
  test('of a Thread on the Reply’s own Model reads a fork of its session and streams its answer, with no progress', async () => {
    contextWindow = 200_000
    const summaries = createSummariesForTest()

    await expect(
      summaries.plan({treeId: TREE, target: THREAD, model: null})
    ).resolves.toEqual({
      model: OPUS,
      tokens: 48_000,
      parts: 1,
      forksSession: true,
    })

    await summaries.start({
      summaryId: SUMMARY,
      treeId: TREE,
      target: THREAD,
      model: {provider: 'claude', model: 'opus'},
    })

    await expect.poll(() => asked).toHaveLength(1)
    expect(asked[0]?.ask).toEqual({
      prompt: 'Sum up this Thread.',
      model: 'opus',
      fork: FORK,
      vendorProgram: {program: null, configDir: '/claude'},
    })

    asked[0]?.answer('Planned.', ['Plan', 'ned.'])

    await expect.poll(finished).toHaveLength(1)
    expect(streamed()).toBe('Planned.')
    expect(progress()).toEqual([])
  })

  test('of a Thread on another Model reads it as text, without its System prompt', async () => {
    contextWindow = 200_000
    const summaries = createSummariesForTest()

    await expect(
      summaries.plan({treeId: TREE, target: THREAD, model: GPT})
    ).resolves.toMatchObject({model: GPT, parts: 1, forksSession: false})

    await summaries.start({
      summaryId: SUMMARY,
      treeId: TREE,
      target: THREAD,
      model: GPT,
    })

    await expect.poll(() => asked).toHaveLength(1)
    const [only] = asked

    expect(only?.provider).toBe('chatgpt')
    expect(only?.ask.fork).toBeUndefined()
    expect(markersIn(only?.ask.prompt ?? '')).toEqual([
      'T1',
      'T2',
      'T3',
      'T4',
      'T13',
      'T14',
    ])
    expect(only?.ask.prompt).not.toContain('pirate')
    expect(only?.ask.prompt).toMatch(
      /<\/conversation>\n\nSum up this Thread\.$/
    )
  })

  test('of a Tree defaults to the last-used Model', async () => {
    contextWindow = 200_000

    await expect(
      createSummariesForTest().plan({
        treeId: TREE,
        target: TREE_TARGET,
        model: null,
      })
    ).resolves.toMatchObject({model: GPT, parts: 1, forksSession: false})
  })
})

test('a Summary the AI answers with no text fails, saying so', async () => {
  contextWindow = 200_000
  await started(THREAD, OPUS)

  await expect.poll(() => asked).toHaveLength(1)
  asked[0]?.answer(' \n')

  await expect.poll(finished).toEqual([
    {
      type: 'SUMMARY_FINISHED',
      summaryId: SUMMARY,
      status: 'failed',
      message:
        'The Summary couldn’t be written: The AI answered with no text. Try again, or pick another Model.',
    },
  ])
})

test('a Summary whose Provider stops mid-run fails, naming the Provider', async () => {
  contextWindow = 200_000
  let ready = true
  deps.hosts = {ready: () => ready, runOneShot}
  await started(THREAD, OPUS)

  await expect.poll(() => asked).toHaveLength(1)
  ready = false
  asked[0]?.fail('The claude host stopped unexpectedly.')

  await expect.poll(finished).toEqual([
    {
      type: 'SUMMARY_FINISHED',
      summaryId: SUMMARY,
      status: 'failed',
      message:
        'The Summary couldn’t be written: Claude stopped while writing it. Try again, or pick another Model.',
    },
  ])
})

describe('Stop', () => {
  test('ends a running Summary as stopped, keeping what streamed so far to save', async () => {
    contextWindow = 200_000
    const summaries = await started(THREAD, OPUS)

    await expect.poll(() => asked).toHaveLength(1)
    asked[0]?.run.onText?.('So far')
    summaries.stop(SUMMARY)

    await expect
      .poll(finished)
      .toEqual([
        {type: 'SUMMARY_FINISHED', summaryId: SUMMARY, status: 'stopped'},
      ])
    expect(asked[0]?.run.signal?.aborted).toBe(true)
    await expect(summaries.save(SUMMARY)).resolves.toEqual({saved: true})
    expect(fs.readFileSync(picked ?? '', 'utf8')).toMatch(/\n\nSo far\n$/)
  })
})

describe('Save as Markdown', () => {
  test('writes a header with the Tree, the Model, the date and the Reply covered, then the Summary', async () => {
    contextWindow = 200_000
    const names: string[] = []
    deps.desktop = {
      pickSaveFile: async name => {
        names.push(name)

        return picked
      },
    }
    const summaries = await started(THREAD, OPUS)

    await expect.poll(() => asked).toHaveLength(1)
    asked[0]?.answer('Three days in Lisbon.', ['Three days in Lisbon.'])
    await expect.poll(finished).toHaveLength(1)

    await expect(summaries.save(SUMMARY)).resolves.toEqual({saved: true})
    expect(names).toEqual(['Lisbon trip - Summary.md'])
    expect(fs.readFileSync(picked ?? '', 'utf8')).toBe(
      [
        '# Summary of Lisbon trip',
        '',
        '- **Covers:** the Thread up to the Reply to “T13 T13 T13 T13 T13”',
        '- **Model:** Claude Opus 5',
        '- **Date:** December 12, 2026',
        '',
        '---',
        '',
        'Three days in Lisbon.',
        '',
      ].join('\n')
    )
  })

  test('of a Tree summary says it covers the whole Tree, holds the whole answer in place of what streamed, and saves nothing once the picker is canceled', async () => {
    contextWindow = 200_000
    const summaries = await started(TREE_TARGET, GPT)

    await expect.poll(() => asked).toHaveLength(1)
    asked[0]?.answer('All of it.', ['Let me read it first. '])
    await expect.poll(finished).toEqual([
      {
        type: 'SUMMARY_FINISHED',
        summaryId: SUMMARY,
        status: 'complete',
        text: 'All of it.',
      },
    ])

    await summaries.save(SUMMARY)

    expect(fs.readFileSync(picked ?? '', 'utf8')).toContain(
      '- **Covers:** the whole Tree\n- **Model:** gpt-5\n'
    )
    expect(fs.readFileSync(picked ?? '', 'utf8')).toMatch(/\n\nAll of it\.\n$/)

    picked = null

    await expect(summaries.save(SUMMARY)).resolves.toEqual({saved: false})
  })

  test('is refused once the Summary is closed, which stops it first', async () => {
    contextWindow = 200_000
    const summaries = await started(THREAD, OPUS)

    await expect.poll(() => asked).toHaveLength(1)
    summaries.close(SUMMARY)

    expect(asked[0]?.run.signal?.aborted).toBe(true)
    await expect(summaries.save(SUMMARY)).resolves.toBeNull()
  })
})
