import type {ExportsDeps} from './main'
import type {Prompt, Reply} from '@uz/contract/turns'

import {fromPartial} from '@total-typescript/shoehorn'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest'

import {createExports} from './main'

const TREE = '00000000-0000-4000-8000-000000000000'
const ROOT_REPLY = '00000000-0000-4000-8000-000000000002'

function prompt(n: number, parent: string | null, text: string): Prompt {
  return fromPartial({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    parentReplyId: parent,
    text,
    attachments: [],
    userEdit: [],
    createdAt: `2026-12-0${n}T10:00:00.000Z`,
  })
}

function reply(n: number, promptN: number): Reply {
  return fromPartial({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    promptId: `00000000-0000-4000-8000-00000000000${promptN}`,
    provider: 'claude',
    model: 'claude-opus-5',
    systemPromptId: TREE,
    status: 'complete',
    content: [{type: 'text', text: `Answer ${n}`}],
    subagents: [],
    files: [],
  })
}

const turns = {
  prompts: [
    prompt(1, null, 'Plan a trip'),
    prompt(3, ROOT_REPLY, 'Three days'),
    prompt(5, ROOT_REPLY, 'A week'),
  ],
  replies: [reply(2, 1), reply(4, 3), reply(6, 5)],
}

let picked: string | null
let dir: string
let deps: ExportsDeps

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-exports-'))
  picked = dir

  deps = {
    trees: {
      get: id =>
        id === TREE
          ? fromPartial({
              title: 'Lisbon trip',
              firstLine: null,
              createdAt: '2026-12-01T10:00:00.000Z',
            })
          : null,
    },
    turns: {list: () => fromPartial(turns)},
    treeFiles: {
      withChangedFiles: async (_treeId, replies) =>
        replies.map(listed => ({
          ...listed,
          files: [{path: 'plan.md', change: 'created', size: 1}],
        })),
    },
    listedModels: () => [
      {
        id: 'claude-opus-5',
        name: 'Claude Opus 5',
        isDefault: true,
        resolvesTo: null,
        needsAppUpdate: false,
      },
    ],
    desktop: {
      pickSaveFile: async name => picked && path.join(picked, name),
      pickFolder: async () => picked,
    },
    systemPromptText: () => 'Be brief.',
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, {recursive: true, force: true})
})

const options = {includeSystemPrompt: false}

describe('saving an Export', () => {
  test('a Thread goes to the file the user picks, with the Tree’s files and Model names', async () => {
    const saved = await createExports(deps).save(
      TREE,
      {kind: 'thread', replyId: ROOT_REPLY},
      options
    )

    expect(saved).toEqual({saved: true})
    const written = fs.readFileSync(path.join(dir, 'Lisbon trip.md'), 'utf8')
    expect(written).toContain('## Claude Opus 5\n\nAnswer 2')
    expect(written).toContain('Files changed: `plan.md`')
  })

  test('one file per Thread makes a new folder beside one already there', async () => {
    fs.mkdirSync(path.join(dir, 'Lisbon trip'))
    fs.writeFileSync(path.join(dir, 'Lisbon trip', 'mine.md'), 'keep me')

    const saved = await createExports(deps).save(
      TREE,
      {kind: 'per-thread'},
      options
    )

    expect(saved).toEqual({saved: true})
    expect(fs.readdirSync(path.join(dir, 'Lisbon trip'))).toEqual(['mine.md'])
    expect(fs.readdirSync(path.join(dir, 'Lisbon trip 2')).toSorted()).toEqual([
      '01 - Three days.md',
      '02 - A week.md',
    ])
  })

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a place the app can’t write to ends in words and a next step',
    async () => {
      fs.chmodSync(dir, 0o500)

      try {
        await expect(
          createExports(deps).save(
            TREE,
            {kind: 'thread', replyId: ROOT_REPLY},
            options
          )
        ).rejects.toThrow(
          'The app isn’t allowed to save there. Pick another place to save it.'
        )
      } finally {
        fs.chmodSync(dir, 0o700)
      }
    }
  )

  test.each([
    {
      failure: Object.assign(new Error('full'), {code: 'ENOSPC'}),
      words:
        'The disk is full. Free some space, or pick another place to save it.',
    },
    {
      failure: Object.assign(new Error('read-only'), {code: 'EROFS'}),
      words: 'That place can’t be written to. Pick another place to save it.',
    },
    {
      failure: new Error('boom'),
      words:
        'The Export couldn’t be saved (boom). Pick another place to save it.',
    },
  ])(
    'one file per Thread failing with $failure.message ends in words and a next step, and leaves no folder',
    async ({failure, words}) => {
      const realWrite = fsp.writeFile
      vi.spyOn(fsp, 'writeFile')
        .mockImplementationOnce(realWrite)
        .mockRejectedValueOnce(failure)

      await expect(
        createExports(deps).save(TREE, {kind: 'per-thread'}, options)
      ).rejects.toThrow(words)
      expect(fs.readdirSync(dir)).toEqual([])
    }
  )

  test('canceling the picker writes nothing', async () => {
    picked = null

    const saved = await createExports(deps).save(
      TREE,
      {kind: 'per-thread'},
      options
    )

    expect(saved).toEqual({saved: false})
    expect(fs.readdirSync(dir)).toEqual([])
  })

  test('a Tree gone answers null', async () => {
    const saved = await createExports(deps).save(
      '00000000-0000-4000-8000-000000000099',
      {kind: 'outline'},
      options
    )

    expect(saved).toBeNull()
  })
})
