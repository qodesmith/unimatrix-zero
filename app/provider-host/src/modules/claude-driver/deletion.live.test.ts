/** Needs a real plan and the env `bun run provider-checks` sets. */
import type {ReplyRecorded, StartReplyEvent} from '@uz/contract/host'

import {heldIdle} from '#modules/test-idle/main'
import {fakeStore} from '#modules/test-store/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {createClaudeDriver, spawnClaude} from './main'
import {projectKeyOf} from './transcripts'

const program = process.env.UZ_LIVE_CLAUDE_PROGRAM ?? ''
const configDir = process.env.UZ_LIVE_CLAUDE_CONFIG ?? ''

function sessionIn(events: StartReplyEvent[]) {
  expect(events.at(-1)).toMatchObject({status: 'complete'})

  const recorded = events.find(
    (event): event is ReplyRecorded => event.type === 'REPLY_RECORDED'
  )

  if (!recorded) throw new Error('The Reply was not recorded')

  return recorded.session.sessionId
}

describe.skipIf(!program || !configDir)('a live Claude', () => {
  it('[dep:claude-delete-session] deletes a session’s transcript and its folder under the config folder the app names, and leaves one with the same id under the folder the host’s CLAUDE_CONFIG_DIR names', async () => {
    const tree = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-tree-'))
    )

    const decoy = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-claude-'))
    const hostFolder = process.env.CLAUDE_CONFIG_DIR
    const idle = heldIdle()
    const exits: Promise<unknown>[] = []

    const vendorProgram = {
      program: {
        path: program,
        build: {url: 'https://x.test/', sha256: '', size: 0},
      },
      configDir,
    }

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
    })

    try {
      const sessionId = sessionIn(
        await Array.fromAsync(
          driver.startReply({
            treeId: crypto.randomUUID(),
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
            tools: DEFAULT_TREE_TOOLS,
            permissionMode: 'full-access',
            hiddenFolders: [],
            treesFolder: '/trees',
            workingCopiesFolder: '/working-copies',
            attachmentFolders: {
              own: '/tree-attachments/own',
              all: '/tree-attachments',
            },
            mcpServers: [],
            skills: [],
            skillRoots: [],
            grants: [],
          })
        )
      )

      idle.pass()
      await Promise.all(exits)

      const project = path.join(configDir, 'projects', projectKeyOf(tree))
      const transcript = path.join(project, `${sessionId}.jsonl`)
      const toolResult = path.join(project, sessionId, 'tool-results', 'a.txt')
      fs.mkdirSync(path.dirname(toolResult), {recursive: true})
      fs.writeFileSync(toolResult, 'kept by claude')

      const decoyProject = path.join(decoy, 'projects', projectKeyOf(tree))
      const decoyTranscript = path.join(decoyProject, `${sessionId}.jsonl`)
      fs.mkdirSync(decoyProject, {recursive: true})
      fs.copyFileSync(transcript, decoyTranscript)
      process.env.CLAUDE_CONFIG_DIR = decoy

      await driver.deleteSessions({sessionIds: [sessionId], vendorProgram})

      expect(fs.existsSync(transcript)).toBe(false)
      expect(fs.existsSync(path.join(project, sessionId))).toBe(false)
      expect(fs.existsSync(decoyTranscript)).toBe(true)
      expect(process.env.CLAUDE_CONFIG_DIR).toBe(decoy)
    } finally {
      if (hostFolder === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = hostFolder

      fs.rmSync(decoy, {recursive: true, force: true})
      fs.rmSync(tree, {recursive: true, force: true})
    }
  }, 180_000)
})
