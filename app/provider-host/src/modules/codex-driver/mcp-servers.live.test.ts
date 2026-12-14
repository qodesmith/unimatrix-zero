import type {SpawnCodex} from './app-server'
import type {
  HostMcpServerStatus,
  ReplyRecorded,
  SessionRef,
  SignInRequest,
  StartReplyEvent,
} from '@uz/contract/host'
import type {McpServerConfig} from '@uz/contract/mcp-servers'
import type {ApprovalAnswer} from '@uz/contract/turns'

import {heldIdle} from '#modules/test-idle/main'
import {
  ACCESS_TOKEN,
  OAUTH_PEEK_WORD,
  actAsBrowser,
  startOAuthMcpServer,
} from '#modules/test-mcp-oauth/main'
import {
  EXITING_MCP_SERVER,
  FAKE_MCP_SERVER_ID,
  PEEK_WORD,
  POKE_WORD,
  callsIn,
  fakeMcpServer,
} from '#modules/test-mcp-server/main'
import {fakeStore} from '#modules/test-store/main'
import {withEmptyHome} from '#modules/test-user-home/main'
import {isReplyEvent} from '@uz/contract/host'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {NEW_REPLY, foldReplyEvent} from '@uz/contract/turns'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, it} from 'vitest'
import {z} from 'zod'

import {createCodexDriver, spawnCodex} from './main'
import {createRecorder} from './recording'
import {RECORDINGS, mcpStandIns} from './replay'

const folder = process.env.UZ_LIVE_CODEX_PROGRAM
const signedIn = process.env.UZ_LIVE_CODEX_HOME

const MODEL = 'gpt-6.1-sol'

const CHEAPEST_MODEL = 'gpt-6-luna'

const KEYCHAIN_SERVICE = 'Codex MCP Credentials'

function newFolder(prefix: string) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
}

function homeFrom(source: string) {
  const home = newFolder('uz-live-codex-')
  fs.copyFileSync(path.join(source, 'auth.json'), path.join(home, 'auth.json'))

  return home
}

const RequestLine = z.looseObject({
  id: z.union([z.number(), z.string()]),
  method: z.string(),
  params: z.looseObject({serverName: z.string().optional()}),
})

function liveDriver(program: string, home: string, start: SpawnCodex) {
  const idle = heldIdle()
  const exits: Promise<unknown>[] = []
  const output: Buffer[] = []
  const statuses: HostMcpServerStatus[] = []

  const driver = createCodexDriver({
    store: fakeStore().client,
    spawn: (command, options) => {
      const child = start(command, options)
      exits.push(once(child, 'exit').catch(() => undefined))
      child.stdout.on('data', (chunk: Buffer) => output.push(chunk))

      return child
    },
    env: withEmptyHome(),
    whenIdle: idle.whenIdle,
  })

  driver.onMcpServerStatus(status => statuses.push(status))

  const vendorProgram: SignInRequest = {
    program: {
      path: program,
      build: {
        url: 'https://example.com/codex.tar.gz',
        sha256: '0'.repeat(64),
        size: 1,
        archive: {format: 'tar.gz', entrypoint: 'bin/codex-app-server'},
      },
    },
    configDir: home,
  }

  async function closed() {
    idle.pass()
    await Promise.all(exits)
  }

  return {driver, vendorProgram, output, statuses, closed}
}

function treeReplies(
  live: ReturnType<typeof liveDriver>,
  tree: string,
  treeId: string
) {
  return async function reply(
    text: string,
    {
      session,
      mcpServers,
      answer = 'allow-once',
      model = MODEL,
    }: {
      session: SessionRef | null
      mcpServers: McpServerConfig[]
      answer?: ApprovalAnswer
      model?: string
    }
  ) {
    const from = live.output.length
    const events: StartReplyEvent[] = []

    for await (const event of live.driver.startReply({
      treeId,
      replyId: crypto.randomUUID(),
      model,
      systemPrompt: 'You answer in as few words as you can.',
      prompt: {text, attachments: [], messageId: crypto.randomUUID()},
      vendorProgram: live.vendorProgram,
      workingCopy: tree,
      session: session && {type: 'continue', ...session},
      thread: [],
      subagentIds: [],
      compactionSettings: {auto: true, threshold: null},
      systemPromptChanged: false,
      tools: DEFAULT_TREE_TOOLS,
      mcpServers,
      permissionMode: 'supervised',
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
    })) {
      events.push(event)

      if (event.type === 'APPROVAL_REQUESTED') {
        await live.driver.answerApproval(event.approvalId, answer)
      }
    }

    const recorded = events.find(
      (event): event is ReplyRecorded => event.type === 'REPLY_RECORDED'
    )

    const {content, status, failure} = events
      .filter(isReplyEvent)
      .reduce(foldReplyEvent, NEW_REPLY)

    if (!recorded) {
      throw new Error(`The Reply was not recorded: ${JSON.stringify(failure)}`)
    }

    const lines = Buffer.concat(live.output.slice(from))
      .toString('utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => z.looseObject({}).parse(JSON.parse(line)))

    return {
      status,
      failure,
      session: recorded.session,
      calls: content.flatMap(part => (part.type === 'tool-call' ? [part] : [])),
      cards: events.flatMap(event =>
        event.type === 'APPROVAL_REQUESTED' ? [event] : []
      ),
      requests: lines.flatMap(line => {
        const request = RequestLine.safeParse(line)

        return request.success ? [request.data] : []
      }),
    }
  }
}

const POKE_ONCE = `Call the \`poke\` tool of the \`${FAKE_MCP_SERVER_ID}\` MCP server once. If it is declined, don’t try again. Reply with only what it returned, or DONE.`

function inKeychain(account: string) {
  if (process.platform !== 'darwin') return false

  const found = spawnSync('security', [
    'find-generic-password',
    '-s',
    KEYCHAIN_SERVICE,
    '-a',
    account,
  ])

  return found.status === 0
}

const CredentialsSchema = z.record(
  z.string(),
  z.looseObject({server_name: z.string(), access_token: z.string()})
)

describe.skipIf(!folder || !signedIn)('a live ChatGPT with MCP servers', () => {
  it('[records] [dep:codex-mcp-servers] [dep:codex-approval-requests] under Supervised, runs a read-only MCP tool with no card, asks before one that writes at its tool call and runs it once allowed, calls nothing once denied and the Reply goes on, answers the next ask from an Always allow with no card, shows each call under Claude’s name with its result, reports the server connected, and drops the server from the thread once the Tree turns it off', async () => {
    if (!folder || !signedIn) return

    const home = homeFrom(signedIn)
    const tree = newFolder('uz-live-tree-')
    const calls = path.join(newFolder('uz-live-mcp-'), 'calls')
    fs.writeFileSync(calls, '')
    const server = fakeMcpServer(calls)

    const recorder = createRecorder(
      [path.join(RECORDINGS, 'mcp-tools.ndjson')],
      {
        workingCopy: tree,
        standIns: mcpStandIns(server),
      }
    )

    const start = process.env.UZ_RECORD === 'yes' ? recorder.spawn : spawnCodex
    const live = liveDriver(folder, home, start)
    const reply = treeReplies(live, tree, crypto.randomUUID())
    const mcpServers = [server]
    const poke = {kind: 'mcp-tool', server: FAKE_MCP_SERVER_ID, tool: 'poke'}

    try {
      const both = await reply(
        `Call the \`peek\` tool of the \`${FAKE_MCP_SERVER_ID}\` MCP server, then its \`poke\` tool, each once, and reply with only the two words they returned.`,
        {session: null, mcpServers}
      )

      const peeked = both.calls.find(
        call => call.toolName === `mcp__${FAKE_MCP_SERVER_ID}__peek`
      )

      const poked = both.calls.find(
        call => call.toolName === `mcp__${FAKE_MCP_SERVER_ID}__poke`
      )

      expect(callsIn(calls)).toEqual(['peek', 'poke'])
      expect(both.cards.map(card => card.action)).toEqual([poke])
      expect(both.cards[0]?.toolCallId).toBe(poked?.toolCallId)
      expect(peeked?.result).toEqual({content: PEEK_WORD, isError: false})
      expect(poked?.result).toEqual({content: POKE_WORD, isError: false})
      expect(
        both.requests.map(request => [
          request.method,
          request.params.serverName,
        ])
      ).toEqual([['mcpServer/elicitation/request', FAKE_MCP_SERVER_ID]])
      expect(live.statuses).toContainEqual({
        type: 'MCP_SERVER_STATUS',
        serverId: FAKE_MCP_SERVER_ID,
        status: 'connected',
      })
      expect(live.statuses.map(status => status.status)).not.toContain('failed')

      const denied = await reply(POKE_ONCE, {
        session: both.session,
        mcpServers,
        answer: 'deny',
      })

      expect(denied.cards.map(card => card.action)).toEqual([poke])
      expect(denied.status).toBe('complete')
      expect(callsIn(calls)).toEqual(['peek', 'poke'])
      expect(denied.calls.map(call => call.result?.isError)).toEqual([true])

      const always = await reply(POKE_ONCE, {
        session: denied.session,
        mcpServers,
        answer: 'always-allow',
      })

      expect(always.cards.map(card => card.action)).toEqual([poke])
      expect(callsIn(calls)).toEqual(['peek', 'poke', 'poke'])

      const granted = await reply(POKE_ONCE, {
        session: always.session,
        mcpServers,
      })

      expect(granted.cards).toEqual([])
      expect(granted.requests.map(request => request.method)).toEqual([
        'mcpServer/elicitation/request',
      ])
      expect(callsIn(calls)).toEqual(['peek', 'poke', 'poke', 'poke'])

      const off = await reply(
        `Call the \`peek\` tool of the \`${FAKE_MCP_SERVER_ID}\` MCP server once. If you have no such tool, reply with only NONE.`,
        {session: granted.session, mcpServers: []}
      )

      expect(off.status).toBe('complete')
      expect(
        off.calls.filter(call => call.toolName.startsWith('mcp__'))
      ).toEqual([])
      expect(callsIn(calls)).toEqual(['peek', 'poke', 'poke', 'poke'])

      await live.closed()
    } finally {
      fs.rmSync(home, {recursive: true, force: true})
      fs.rmSync(tree, {recursive: true, force: true})
      fs.rmSync(path.dirname(calls), {recursive: true, force: true})
    }
  }, 600_000)

  it('[dep:codex-mcp-sign-in] after a sign-in to an MCP server a Thread holds, the next Prompt sent at once gets a Reply that calls the server', async () => {
    if (!folder || !signedIn) return

    const home = homeFrom(signedIn)
    const tree = newFolder('uz-live-tree-')
    const oauth = await startOAuthMcpServer()
    const live = liveDriver(folder, home, spawnCodex)
    const reply = treeReplies(live, tree, crypto.randomUUID())
    const mcpServers = [oauth.config]

    try {
      const first = await reply('Reply with only OK.', {
        session: null,
        mcpServers,
        model: CHEAPEST_MODEL,
      })

      expect(live.statuses).toContainEqual(
        expect.objectContaining({
          serverId: oauth.config.id,
          status: 'needs-sign-in',
        })
      )

      await live.driver.mcpSignIn(
        {server: oauth.config, vendorProgram: live.vendorProgram},
        url => void actAsBrowser(url),
        new AbortController().signal
      )

      const next = await reply(
        `Call the \`peek\` tool of the \`${oauth.config.id}\` MCP server once, and reply with only what it returned.`,
        {session: first.session, mcpServers, model: CHEAPEST_MODEL}
      )

      expect(next.failure).toBeNull()
      expect(next.status).toBe('complete')
      expect(oauth.calls).toEqual(['peek'])
      expect(
        next.calls.find(
          call => call.toolName === `mcp__${oauth.config.id}__peek`
        )?.result
      ).toEqual({content: OAUTH_PEEK_WORD, isError: false})

      await live.closed()
    } finally {
      await oauth.close()
      fs.rmSync(home, {recursive: true, force: true})
      fs.rmSync(tree, {recursive: true, force: true})
    }
  }, 300_000)
})

describe.skipIf(!folder)(
  'a live Codex nobody signed in to, with MCP servers',
  () => {
    it('[dep:codex-mcp-sign-in] signs in to an MCP server that wants OAuth through a thread of its own, keeping its tokens in CODEX_HOME/.credentials.json and not the Keychain, and reports the server needing a sign-in, then connected', async () => {
      if (!folder) return

      const home = newFolder('uz-live-codex-')
      const oauth = await startOAuthMcpServer()
      const live = liveDriver(folder, home, spawnCodex)
      const id = 'fake-oauth'
      const pages: string[] = []

      function shown() {
        return live.statuses
          .filter(status => status.serverId === id)
          .map(status => status.status)
      }

      async function signInWhenAsked(url: string) {
        await expect.poll(shown).toContain('needs-sign-in')
        await actAsBrowser(url)
      }

      try {
        await live.driver.mcpSignIn(
          {
            server: {
              id,
              transport: {type: 'http', url: oauth.url, headers: {}},
            },
            vendorProgram: live.vendorProgram,
          },
          url => {
            pages.push(url)
            void signInWhenAsked(url)
          },
          new AbortController().signal
        )

        expect(pages).toHaveLength(1)
        expect(shown()).toEqual([
          'pending',
          'needs-sign-in',
          'pending',
          'connected',
        ])

        const credentials = CredentialsSchema.parse(
          JSON.parse(
            fs.readFileSync(path.join(home, '.credentials.json'), 'utf8')
          )
        )

        const keys = Object.keys(credentials).filter(key =>
          key.startsWith(`${id}|`)
        )

        expect(keys).toHaveLength(1)
        expect(credentials[keys[0] ?? '']?.access_token).toBe(ACCESS_TOKEN)
        expect(inKeychain(keys[0] ?? '')).toBe(false)

        await live.closed()
      } finally {
        await oauth.close()
        fs.rmSync(home, {recursive: true, force: true})
      }
    }, 120_000)

    it('[dep:codex-mcp-status-check] [dep:codex-mcp-sign-in] reads each server’s status with no Prompt, on a thread kept out of the history: one behind OAuth needs a sign-in, the fake stdio server is connected, and one whose program exits at once failed, and Codex names the exiting one’s cause twice', async () => {
      if (!folder) return

      const home = newFolder('uz-live-codex-')
      const tree = newFolder('uz-live-tree-')
      const oauth = await startOAuthMcpServer()
      const live = liveDriver(folder, home, spawnCodex)

      try {
        await live.driver.checkMcpServers({
          servers: [
            {
              id: 'fake-oauth',
              transport: {type: 'http', url: oauth.url, headers: {}},
            },
            fakeMcpServer(path.join(tree, 'mcp-calls.txt')),
            EXITING_MCP_SERVER,
          ],
          vendorProgram: live.vendorProgram,
        })

        expect(
          Object.fromEntries(
            live.statuses.map(({serverId, status}) => [serverId, status])
          )
        ).toEqual({
          'fake-oauth': 'needs-sign-in',
          [FAKE_MCP_SERVER_ID]: 'connected',
          [EXITING_MCP_SERVER.id]: 'failed',
        })
        expect(Buffer.concat(live.output).toString('utf8')).toContain(
          'connection closed: initialize response: connection closed: initialize response'
        )

        await live.closed()
      } finally {
        await oauth.close()
        fs.rmSync(home, {recursive: true, force: true})
        fs.rmSync(tree, {recursive: true, force: true})
      }
    }, 120_000)
  }
)
