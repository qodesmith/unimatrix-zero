import type {
  ReplyRequest,
  SignInRequest,
  StartReplyEvent,
} from '@uz/contract/host'
import type {UsageReport} from '@uz/contract/providers'

import {heldIdle} from '#modules/test-idle/main'
import {RECORDED_TREE_ID} from '#modules/test-recordings/main'
import {fakeStore} from '#modules/test-store/main'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {createClaudeDriver, spawnClaude} from './main'
import {TOOLS_BUT_SUBAGENTS} from './replay'

const program = process.env.UZ_LIVE_CLAUDE_PROGRAM ?? ''
const configDir = process.env.UZ_LIVE_CLAUDE_CONFIG ?? ''

const vendorProgram: SignInRequest = {
  program: {
    path: program,
    build: {url: 'https://x.test/', sha256: '', size: 0},
  },
  configDir,
}

function liveDriver() {
  const idle = heldIdle()
  const refreshIdle = heldIdle()
  const exits: Promise<unknown>[] = []
  const reports: UsageReport[] = []

  const driver = createClaudeDriver({
    store: fakeStore().client,
    spawn: options => {
      const child = spawnClaude(options)
      exits.push(
        new Promise(resolve => {
          child.on('exit', resolve)
        })
      )

      return child
    },
    whenIdle: idle.whenIdle,
    refreshIdle: refreshIdle.whenIdle,
  })

  driver.onUsage(report => reports.push(report))

  return {
    driver,
    reports,
    exits,
    async done() {
      idle.pass()
      refreshIdle.pass()
      await Promise.all(exits)
    },
  }
}

function replyRequest(tree: string): ReplyRequest {
  return {
    treeId: RECORDED_TREE_ID,
    replyId: crypto.randomUUID(),
    model: 'haiku',
    systemPrompt: 'You answer in as few words as you can.',
    prompt: {
      text: 'Reply with the single word TEAL.',
      attachments: [],
      messageId: crypto.randomUUID(),
    },
    vendorProgram,
    workingCopy: tree,
    session: null,
    thread: [],
    subagentIds: [],
    compactionSettings: {auto: true, threshold: null},
    systemPromptChanged: false,
    tools: TOOLS_BUT_SUBAGENTS,
    mcpServers: [],
    permissionMode: 'full-access',
    hiddenFolders: [],
    treesFolder: '/trees',
    workingCopiesFolder: '/working-copies',
    attachmentFolders: {
      own: '/tree-attachments/own',
      all: '/tree-attachments',
    },
    skills: [],
    skillRoots: [],
    grants: [],
  }
}

function idsOf(report: UsageReport | undefined) {
  return report?.windows.map(window => window.id) ?? []
}

describe.skipIf(!program)('a live Claude', () => {
  it('[dep:claude-usage-read] reads the plan’s windows and each Model’s weekly on a `claude` that has carried no Turn', async () => {
    const live = liveDriver()

    try {
      await live.driver.readUsage(vendorProgram, true)

      expect(live.exits).toHaveLength(1)
      expect(live.reports).toHaveLength(1)
      const [read] = live.reports
      expect(read).toMatchObject({partial: false, readable: true})
      expect(idsOf(read)).toEqual(
        expect.arrayContaining(['five_hour', 'seven_day'])
      )
      expect(read?.windows.some(window => window.model !== null)).toBe(true)
    } finally {
      await live.done()
    }
  }, 120_000)

  it('[dep:claude-rate-limit-windows] brings both windows with a Turn', async () => {
    const live = liveDriver()

    const tree = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-tree-'))
    )

    try {
      const events = await Array.fromAsync(
        live.driver.startReply(replyRequest(tree))
      )

      expect(events.at(-1)).toMatchObject({status: 'complete'})
      expect(live.reports.length).toBeGreaterThan(0)

      for (const report of live.reports) {
        expect(report.partial).toBe(true)
        expect(idsOf(report)).toEqual(['five_hour', 'seven_day'])
      }
    } finally {
      await live.done()
      fs.rmSync(tree, {recursive: true, force: true})
    }
  }, 120_000)

  it('[dep:claude-usage-read] reads on a `claude` writing a Reply, and the Reply finishes', async () => {
    const live = liveDriver()

    const tree = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-tree-'))
    )

    try {
      const deltas: string[] = []
      let reading: Promise<void> | null = null
      let finished: StartReplyEvent | null = null

      for await (const event of live.driver.startReply(replyRequest(tree))) {
        if (event.type === 'TEXT_DELTA') {
          deltas.push(event.delta)
          reading ??= live.driver.readUsage(vendorProgram, false)
        }

        finished = event
      }

      await reading

      expect(finished).toMatchObject({status: 'complete'})
      expect(deltas.join('')).toMatch(/TEAL/iv)
      expect(live.exits).toHaveLength(1)
      const read = live.reports.find(report => !report.partial)
      expect(read).toMatchObject({readable: true})
      expect(idsOf(read)).toEqual(
        expect.arrayContaining(['five_hour', 'seven_day'])
      )
    } finally {
      await live.done()
      fs.rmSync(tree, {recursive: true, force: true})
    }
  }, 120_000)
})
