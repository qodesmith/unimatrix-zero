/** Needs a real plan and the env `bun run provider-checks` sets. */
import type {
  ReplyRecorded,
  SessionRef,
  StartReplyEvent,
} from '@uz/contract/host'

import {heldIdle} from '#modules/test-idle/main'
import {fakeStore} from '#modules/test-store/main'
import {withEmptyHome} from '#modules/test-user-home/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'

import {createCodexDriver, spawnCodex} from './main'
import {folderOf} from './rollouts'

const folder = process.env.UZ_LIVE_CODEX_PROGRAM
const signedIn = process.env.UZ_LIVE_CODEX_HOME

const MODEL = 'gpt-6.1-sol'

function homeFrom(source: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-codex-'))
  fs.copyFileSync(path.join(source, 'auth.json'), path.join(home, 'auth.json'))

  return home
}

function recordedIn(events: StartReplyEvent[]) {
  expect(events.at(-1)).toMatchObject({status: 'complete'})

  const recorded = events.find(
    (event): event is ReplyRecorded => event.type === 'REPLY_RECORDED'
  )

  if (!recorded) throw new Error('The Reply was not recorded')

  return recorded.session
}

describe.skipIf(!folder || !signedIn)('a live ChatGPT', () => {
  it('[dep:codex-thread-delete] deletes a thread’s rollout, refusing a fork’s parent while the fork is there and deleting it once the fork is gone', async () => {
    if (!folder || !signedIn) return

    const store = fakeStore()
    const home = homeFrom(signedIn)
    const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-tree-'))
    const idle = heldIdle()
    const exits: Promise<unknown>[] = []

    const vendorProgram = {
      program: {
        path: folder,
        build: {
          url: 'https://example.com/codex.tar.gz',
          sha256: '0'.repeat(64),
          size: 1,
          archive: {
            format: 'tar.gz' as const,
            entrypoint: 'bin/codex-app-server',
          },
        },
      },
      configDir: home,
    }

    const driver = createCodexDriver({
      store: store.client,
      spawn: (command, options) => {
        const child = spawnCodex(command, options)
        exits.push(once(child, 'exit').catch(() => undefined))

        return child
      },
      env: withEmptyHome(),
      whenIdle: idle.whenIdle,
    })

    async function reply(text: string, session: SessionRef | null) {
      return recordedIn(
        await Array.fromAsync(
          driver.startReply({
            treeId: crypto.randomUUID(),
            replyId: crypto.randomUUID(),
            model: MODEL,
            systemPrompt: 'You answer in as few words as you can.',
            prompt: {text, attachments: [], messageId: crypto.randomUUID()},
            vendorProgram,
            workingCopy: tree,
            session: session && {...session, type: 'fork'},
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
    }

    function rolloutsOf(session: SessionRef) {
      const {projectKey, sessionId} = folderOf(session.sessionId)

      return [...store.filesOf(projectKey, sessionId).keys()].map(file =>
        path.join(home, ...file.split('/'))
      )
    }

    try {
      const parent = await reply('Say hi in three words.', null)
      const fork = await reply('Now say bye in three words.', parent)
      const [parentRollout] = rolloutsOf(parent)

      const forkRollouts = rolloutsOf(fork).filter(
        file => file !== parentRollout
      )

      expect(parentRollout && fs.existsSync(parentRollout)).toBe(true)
      expect(forkRollouts).toHaveLength(1)
      expect(forkRollouts.every(file => fs.existsSync(file))).toBe(true)

      await driver.deleteSessions({
        sessionIds: [parent.sessionId],
        vendorProgram,
      })

      expect(fs.existsSync(parentRollout ?? '')).toBe(true)

      idle.pass()
      await Promise.all(exits)

      await driver.deleteSessions({
        sessionIds: [parent.sessionId, fork.sessionId],
        vendorProgram,
      })

      expect(
        [parentRollout, ...forkRollouts].filter(file =>
          fs.existsSync(file ?? '')
        )
      ).toEqual([])

      idle.pass()
      await Promise.all(exits)
    } finally {
      fs.rmSync(home, {recursive: true, force: true})
      fs.rmSync(tree, {recursive: true, force: true})
    }
  }, 180_000)
})
