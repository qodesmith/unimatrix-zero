import type {ExportSource} from './markdown'
import type {Attachment} from '@uz/contract/attachments'
import type {Prompt, Reply} from '@uz/contract/turns'

import {describe, expect, test} from 'vitest'

import {exportFiles} from './markdown'

const TREE = '00000000-0000-4000-8000-000000000000'
const PLAIN = '00000000-0000-4000-8000-0000000000a1'
const PIRATE = '00000000-0000-4000-8000-0000000000a2'

function id(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

function attachment(name: string): Attachment {
  return {
    id: id(900 + name.length),
    name,
    mediaType: 'application/pdf',
    size: 1000,
    shrunkSize: null,
    folderPath: null,
    missing: false,
    extraction: null,
  }
}

function prompt(
  n: number,
  parent: number | null,
  text: string,
  extra: Partial<Prompt> = {}
): Prompt {
  return {
    id: id(n),
    treeId: TREE,
    parentReplyId: parent === null ? null : id(parent),
    text,
    attachments: [],
    userEdit: [],
    createdAt: `2026-12-0${n % 9 || 1}T10:00:00.000Z`,
    ...extra,
  }
}

function reply(n: number, promptN: number, extra: Partial<Reply>): Reply {
  return {
    id: id(n),
    treeId: TREE,
    promptId: id(promptN),
    provider: 'claude',
    model: 'claude-opus-5',
    systemPromptId: PLAIN,
    status: 'complete',
    content: [],
    contextSize: null,
    contextWindow: null,
    failure: null,
    compacted: false,
    rebuilt: false,
    subagents: [],
    files: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    ...extra,
  }
}

const source: ExportSource = {
  title: 'Lisbon trip',
  date: 'December 1, 2026',
  prompts: [
    prompt(1, null, 'Plan a trip to Lisbon.', {
      attachments: [attachment('itinerary.pdf')],
    }),
    prompt(3, 2, 'Make it three days, with hotels.'),
    prompt(5, 4, 'Add a museum each day', {
      userEdit: [{path: 'notes.md', change: 'edited', size: 40}],
    }),
    prompt(7, 2, '   ', {attachments: [attachment('map.png')]}),
    prompt(9, 4, 'Skip the museums.', {createdAt: '2026-12-09T10:00:00.000Z'}),
  ],
  replies: [
    reply(2, 1, {
      content: [
        {type: 'text', text: 'I looked up the season first.\n'},
        {
          type: 'tool-call',
          toolCallId: 'search',
          toolName: 'WebSearch',
          args: '{"query":"Lisbon in spring"}',
          result: {content: 'Mild, 20°C', isError: false},
        },
        {
          type: 'tool-call',
          toolCallId: 'fetch',
          toolName: 'WebFetch',
          args: '{}',
          result: {content: 'Timed out', isError: true},
        },
        {type: 'text', text: 'Spring is mild. I saved a plan to `notes.md`.'},
      ],
      files: [
        {path: 'notes.md', change: 'created', size: 30},
        {path: 'packing.md', change: 'created', size: 12},
      ],
    }),
    reply(4, 3, {
      content: [
        {type: 'text', text: 'I asked two helpers.'},
        {
          type: 'tool-call',
          toolCallId: 'task-1',
          toolName: 'Task',
          args: '{}',
          result: {content: 'Hotel Avenida', isError: false},
        },
        {type: 'text', text: 'Stay at **Hotel Avenida**.'},
      ],
      subagents: [
        {
          id: 'hotels',
          parentId: null,
          toolCallId: 'task-1',
          task: 'Find <3 star> hotels',
          model: 'claude-haiku-5',
          status: 'complete',
          tokens: 900,
          result: 'Hotel Avenida, near the river.',
        },
        {
          id: 'prices',
          parentId: 'hotels',
          toolCallId: null,
          task: 'Check prices',
          model: null,
          status: 'stopped',
          tokens: null,
          result: null,
        },
      ],
    }),
    reply(6, 5, {
      status: 'stopped',
      content: [{type: 'text', text: 'Day one: the Gulbenkian.'}],
    }),
    reply(8, 7, {
      status: 'failed',
      provider: 'chatgpt',
      model: 'gpt-6',
      systemPromptId: PIRATE,
      failure: {code: 'connection-lost', message: 'The connection was lost.'},
    }),
    reply(10, 9, {content: [{type: 'text', text: 'Then walk the Alfama.'}]}),
  ],
  modelName: (_provider, model) =>
    ({
      'claude-opus-5': 'Claude Opus 5',
      'claude-haiku-5': 'Claude Haiku 5',
      'gpt-6': 'GPT-6',
    })[model] ?? model,
  systemPromptText: promptId =>
    ({[PLAIN]: 'Be brief.', [PIRATE]: 'Talk like a pirate.\nAlways.'})[
      promptId
    ] ?? null,
}

function snapshot(name: string) {
  return `./__snapshots__/${name}`
}

describe('exportFiles', () => {
  test('a Thread is one file from the root to its Reply, Subagents as details', async () => {
    const {folder, files} = exportFiles(
      source,
      {kind: 'thread', replyId: id(6)},
      {includeSystemPrompt: false}
    )

    expect(folder).toBeNull()
    expect(files.map(file => file.name)).toEqual(['Lisbon trip.md'])
    await expect(files[0].markdown).toMatchFileSnapshot(snapshot('thread.md'))
  })

  test('the outline holds every Branch as nested headings, with the System prompt where it changes', async () => {
    const {folder, files} = exportFiles(
      source,
      {kind: 'outline'},
      {includeSystemPrompt: true}
    )

    expect(folder).toBeNull()
    expect(files.map(file => file.name)).toEqual(['Lisbon trip.md'])
    await expect(files[0].markdown).toMatchFileSnapshot(snapshot('outline.md'))
  })

  test('one file per Thread fills a folder named after the Tree, depth-first', async () => {
    const {folder, files} = exportFiles(
      source,
      {kind: 'per-thread'},
      {includeSystemPrompt: false}
    )

    expect(folder).toBe('Lisbon trip')
    expect(files.map(file => file.name)).toEqual([
      '01 - Add a museum each day.md',
      '02 - Skip the museums.md',
      '03 - map.png.md',
    ])
    await expect(files[2]?.markdown).toMatchFileSnapshot(
      snapshot('per-thread-03.md')
    )
  })

  test('a file name drops what a drive refuses and keeps the first words', () => {
    const {folder, files} = exportFiles(
      {
        ...source,
        title: 'What: a "plan"?',
        prompts: [
          prompt(
            1,
            null,
            'Is a/b <better> than c\\d, or should we wait until the weekend is over?'
          ),
        ],
        replies: [reply(2, 1, {})],
      },
      {kind: 'per-thread'},
      {includeSystemPrompt: false}
    )

    expect(folder).toBe('What a plan')
    expect(files.map(file => file.name)).toEqual([
      '01 - Is ab better than cd, or should we wait.md',
    ])
  })

  test('a file name cut after a sentence drops its dot, so it never ends in two', () => {
    const {files} = exportFiles(
      {
        ...source,
        prompts: [
          prompt(1, null, 'We should plan a long and lovely trip. Then we go'),
        ],
        replies: [reply(2, 1, {})],
      },
      {kind: 'per-thread'},
      {includeSystemPrompt: false}
    )

    expect(files.map(file => file.name)).toEqual([
      '01 - We should plan a long and lovely trip.md',
    ])
  })

  test('a file name led by emoji keeps 40 whole characters, never half an emoji', () => {
    const {files} = exportFiles(
      {
        ...source,
        prompts: [prompt(1, null, `😀x${'😀'.repeat(45)}`)],
        replies: [reply(2, 1, {})],
      },
      {kind: 'per-thread'},
      {includeSystemPrompt: false}
    )

    expect(files.map(file => file.name)).toEqual([
      `01 - 😀x${'😀'.repeat(38)}.md`,
    ])
  })

  test('a long non-Latin Tree name is cut to fit a Linux folder name, never mid-character', () => {
    const {folder} = exportFiles(
      {...source, title: '旅'.repeat(200)},
      {kind: 'per-thread'},
      {includeSystemPrompt: false}
    )

    expect(Buffer.byteLength(folder ?? '')).toBeLessThanOrEqual(200)
    expect(folder).toBe('旅'.repeat(66))
  })

  test('a Reply missing from the Tree is refused', () => {
    expect(() =>
      exportFiles(
        source,
        {kind: 'thread', replyId: id(99)},
        {includeSystemPrompt: false}
      )
    ).toThrow('That Reply no longer exists.')
  })

  test('a Tree with no Prompts is refused', () => {
    expect(() =>
      exportFiles(
        {...source, prompts: [], replies: []},
        {kind: 'outline'},
        {includeSystemPrompt: false}
      )
    ).toThrow('This Tree has nothing to export yet. Send a Prompt first.')
  })
})
