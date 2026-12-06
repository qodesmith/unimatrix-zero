/** Needs a real plan and the env `bun run provider-checks` sets. */
import type {
  HostMcpServerStatus,
  ReplyRequest,
  StartReplyEvent,
} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {ApprovalAnswer} from '@uz/contract/turns'

import {heldIdle} from '#modules/test-idle/main'
import {
  OAUTH_MCP_SERVER_ID,
  actAsBrowser,
  startOAuthMcpServer,
} from '#modules/test-mcp-oauth/main'
import {
  FAKE_MCP_SERVER_ID,
  PEEK_WORD,
  POKE_WORD,
  callsIn,
  fakeMcpServer,
} from '#modules/test-mcp-server/main'
import {RECORDED_TREE_ID} from '#modules/test-recordings/main'
import {fakeStore} from '#modules/test-store/main'
import {isReplyEvent} from '@uz/contract/host'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {NEW_REPLY, foldReplyEvent} from '@uz/contract/turns'
import {spawn, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'
import {z} from 'zod'

import {createClaudeDriver, spawnClaude} from './main'
import {createRecorder} from './recording'
import {RECORDINGS} from './replay'

const program = process.env.UZ_LIVE_CLAUDE_PROGRAM ?? ''
const configDir = process.env.UZ_LIVE_CLAUDE_CONFIG ?? ''
const recording = process.env.UZ_RECORD === 'yes'

/** In the Tree's folder, which a replay swaps for its own. */
const CALLS = 'mcp-calls.txt'

const PEEK_THEN_POKE = `Call the peek tool of the ${FAKE_MCP_SERVER_ID} MCP server, then its poke tool, once each, one after the other. Then reply with only the two words they returned, separated by a space.`

const POKE_ONCE = `Call the poke tool of the ${FAKE_MCP_SERVER_ID} MCP server once, with no retry whatever happens. Then reply with only the word DONE.`

const POKE_TWICE = `Call the poke tool of the ${FAKE_MCP_SERVER_ID} MCP server twice, one call after the other. Then reply with only the word DONE.`

type Streamed = StartReplyEvent

const EXITS_AT_ONCE = {
  id: 'exits-at-once',
  transport: {
    type: 'stdio',
    command: process.execPath,
    args: ['-e', 'process.exit(1)'],
    env: {ELECTRON_RUN_AS_NODE: '1'},
  },
} as const satisfies McpServerConfig

function newFolder() {
  return fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-tree-'))
  )
}

function liveDriver(files: string[], config = configDir) {
  const recorder = createRecorder(
    ({command, args, cwd, env, signal}) =>
      spawn(command, args, {cwd, env, signal, stdio: 'pipe'}),
    files.map(name => path.join(RECORDINGS, name)),
    config
  )

  const idle = heldIdle()
  const exits: Promise<unknown>[] = []
  const start = recording && files.length > 0 ? recorder.spawn : spawnClaude
  const statuses: HostMcpServerStatus[] = []

  const driver = createClaudeDriver({
    store: fakeStore().client,
    spawn: options => {
      const child = start(options)
      exits.push(
        new Promise(resolve => {
          child.on('exit', resolve)
        })
      )

      return child
    },
    whenIdle: idle.whenIdle,
  })

  driver.onMcpServerStatus(status => statuses.push(status))

  return {
    driver,
    statuses,
    async done() {
      idle.pass()
      await Promise.all(exits)

      if (recording) await recorder.done()
    },
  }
}

function request(
  text: string,
  tree: string,
  mcpServers: ReplyRequest['mcpServers'],
  config = configDir
): ReplyRequest {
  return {
    treeId: RECORDED_TREE_ID,
    replyId: crypto.randomUUID(),
    model: 'haiku',
    systemPrompt: 'You answer in as few words as you can.',
    prompt: {text, attachments: [], messageId: crypto.randomUUID()},
    vendorProgram: {
      program: {
        path: program,
        build: {url: 'https://x.test/', sha256: '', size: 0},
      },
      configDir: config,
    },
    workingCopy: tree,
    session: null,
    thread: [],
    compactionSettings: {auto: true, threshold: null},
    systemPromptChanged: false,
    tools: DEFAULT_TREE_TOOLS,
    mcpServers,
    permissionMode: 'supervised',
    hiddenFolders: [],
    treesFolder: '/trees',
    workingCopiesFolder: '/working-copies',
    attachmentFolders: {own: '/tree-attachments/own', all: '/tree-attachments'},
    grants: [],
  }
}

async function answering(
  live: ReturnType<typeof liveDriver>,
  sent: ReplyRequest,
  answers: ApprovalAnswer[]
) {
  const events: Streamed[] = []
  const left = [...answers]

  for await (const event of live.driver.startReply(sent)) {
    events.push(event)

    if (event.type === 'APPROVAL_REQUESTED') {
      await live.driver.answerApproval(event.approvalId, left.shift() ?? 'deny')
    }
  }

  return events
}

function shown(events: Streamed[]) {
  return events.filter(isReplyEvent).reduce(foldReplyEvent, NEW_REPLY)
}

function toolCallsIn(events: Streamed[]) {
  return shown(events).content.flatMap(part =>
    part.type === 'tool-call' ? [part] : []
  )
}

function asked(events: Streamed[]) {
  return events.flatMap(event =>
    event.type === 'APPROVAL_REQUESTED' ? [event.action] : []
  )
}

const POKE = {kind: 'mcp-tool', server: FAKE_MCP_SERVER_ID, tool: 'poke'}

/** `claude` names its Keychain item after a hash of the config folder. */
function keychainItemOf(folder: string) {
  return `Claude Code-credentials-${createHash('sha256').update(folder).digest('hex').slice(0, 8)}`
}

const KeychainItemSchema = z.looseObject({
  mcpOAuth: z.record(z.string(), z.unknown()),
})

function keychainItem(name: string) {
  const {status, stdout} = spawnSync(
    '/usr/bin/security',
    ['find-generic-password', '-s', name, '-w'],
    {encoding: 'utf8'}
  )

  if (status !== 0) return null

  const raw = stdout.trim()

  const text = /^[\da-f]+$/u.test(raw)
    ? Buffer.from(raw, 'hex').toString('utf8')
    : raw

  return KeychainItemSchema.parse(JSON.parse(text))
}

describe.skipIf(!program || !configDir)(
  'a live Claude with MCP servers',
  () => {
    it('[records] [dep:claude-mcp-servers] under Supervised, runs a read-only MCP tool with no card, and asks at its tool call before one that changes something, which runs once allowed, reporting the server connected', async () => {
      const live = liveDriver(['mcp-allowed.ndjson'])
      const tree = newFolder()

      try {
        const events = await answering(
          live,
          request(PEEK_THEN_POKE, tree, [
            fakeMcpServer(path.join(tree, CALLS)),
          ]),
          ['allow-once']
        )

        const [peek, poke] = toolCallsIn(events)

        expect(events.at(-1)).toMatchObject({status: 'complete'})
        expect(callsIn(path.join(tree, CALLS))).toEqual(['peek', 'poke'])
        expect(asked(events)).toEqual([POKE])
        expect(
          events.find(event => event.type === 'APPROVAL_REQUESTED')
        ).toMatchObject({toolCallId: poke?.toolCallId})
        expect([peek?.result?.isError, poke?.result?.isError]).toEqual([
          false,
          false,
        ])
        expect(shown(events).content).toContainEqual(
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining(`${PEEK_WORD} ${POKE_WORD}`),
          })
        )
        expect(live.statuses).toContainEqual({
          type: 'MCP_SERVER_STATUS',
          serverId: FAKE_MCP_SERVER_ID,
          status: 'connected',
        })

        await live.done()
      } finally {
        fs.rmSync(tree, {recursive: true, force: true})
      }
    }, 300_000)

    it('[records] [dep:claude-mcp-servers] under Supervised, never calls an MCP tool the user denies, and the Reply goes on', async () => {
      const live = liveDriver(['mcp-denied.ndjson'])
      const tree = newFolder()

      try {
        const events = await answering(
          live,
          request(POKE_ONCE, tree, [fakeMcpServer(path.join(tree, CALLS))]),
          ['deny']
        )

        expect(events.at(-1)).toMatchObject({status: 'complete'})
        expect(asked(events)).toEqual([POKE])
        expect(callsIn(path.join(tree, CALLS))).toEqual([])
        expect(toolCallsIn(events)[0]?.result?.isError).toBe(true)

        await live.done()
      } finally {
        fs.rmSync(tree, {recursive: true, force: true})
      }
    }, 300_000)

    it('[records] [dep:claude-mcp-servers] under Supervised, asks once for two calls of an MCP tool after Always allow', async () => {
      const live = liveDriver(['mcp-always-allowed.ndjson'])
      const tree = newFolder()

      try {
        const events = await answering(
          live,
          request(POKE_TWICE, tree, [fakeMcpServer(path.join(tree, CALLS))]),
          ['always-allow']
        )

        expect(events.at(-1)).toMatchObject({status: 'complete'})
        expect(callsIn(path.join(tree, CALLS))).toEqual(['poke', 'poke'])
        expect(asked(events)).toEqual([POKE])

        await live.done()
      } finally {
        fs.rmSync(tree, {recursive: true, force: true})
      }
    }, 300_000)

    /**
     * A scratch config folder keeps the tokens out of the dev sign-in's
     * Keychain item; its `claude` is signed out, so the Reply after fails, but
     * only once `init` has reported the server.
     */
    it('[dep:claude-mcp-authenticate] signs in to an MCP server behind OAuth through a page the app opens, clears the needs-sign-in cache, and a Reply then finds the server connected', async () => {
      const scratch = newFolder()
      const tree = newFolder()
      const item = keychainItemOf(scratch)
      const server = await startOAuthMcpServer()
      const live = liveDriver([], scratch)
      const browsed: Promise<void>[] = []

      try {
        await live.driver.mcpSignIn(
          {
            server: server.config,
            vendorProgram: request('', tree, [], scratch).vendorProgram,
          },
          page => {
            browsed.push(actAsBrowser(page))
          },
          new AbortController().signal
        )

        expect(browsed).toHaveLength(1)
        await Promise.all(browsed)
        expect(
          fs.existsSync(path.join(scratch, 'mcp-needs-auth-cache.json'))
        ).toBe(false)
        expect(
          Object.keys(keychainItem(item)?.mcpOAuth ?? {}).some(key =>
            key.startsWith(`${OAUTH_MCP_SERVER_ID}|`)
          )
        ).toBe(true)

        await Array.fromAsync(
          live.driver.startReply(
            request(
              'Reply with the single word OK.',
              tree,
              [server.config],
              scratch
            )
          )
        )

        expect(live.statuses).toContainEqual({
          type: 'MCP_SERVER_STATUS',
          serverId: OAUTH_MCP_SERVER_ID,
          status: 'connected',
        })

        await live.done()
      } finally {
        await server.close()
        spawnSync('/usr/bin/security', ['delete-generic-password', '-s', item])
        fs.rmSync(scratch, {recursive: true, force: true})
        fs.rmSync(tree, {recursive: true, force: true})
      }
    }, 300_000)

    it('[dep:claude-mcp-status-check] reads each server’s status with no Prompt: one behind OAuth needs a sign-in, the fake stdio server is connected, and one whose program exits at once failed', async () => {
      const scratch = newFolder()
      const tree = newFolder()
      const oauth = await startOAuthMcpServer()
      const live = liveDriver([], scratch)

      try {
        await live.driver.checkMcpServers({
          servers: [
            oauth.config,
            fakeMcpServer(path.join(tree, CALLS)),
            EXITS_AT_ONCE,
          ],
          vendorProgram: request('', tree, [], scratch).vendorProgram,
        })

        expect(
          Object.fromEntries(
            live.statuses.map(({serverId, status}) => [serverId, status])
          )
        ).toEqual({
          [OAUTH_MCP_SERVER_ID]: 'needs-sign-in',
          [FAKE_MCP_SERVER_ID]: 'connected',
          [EXITS_AT_ONCE.id]: 'failed',
        })

        await live.done()
      } finally {
        await oauth.close()
        fs.rmSync(scratch, {recursive: true, force: true})
        fs.rmSync(tree, {recursive: true, force: true})
      }
    }, 300_000)
  }
)
