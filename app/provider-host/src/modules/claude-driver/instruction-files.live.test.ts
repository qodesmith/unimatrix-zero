/** Needs a real plan and the env `bun run provider-checks` sets. */
import type {Options} from '@anthropic-ai/claude-agent-sdk'
import type {StartReplyEvent} from '@uz/contract/host'

import {heldIdle} from '#modules/test-idle/main'
import {
  CODE_WORDS,
  PLAIN_WORD,
  codeWordsIn,
  foldersWithInstructions,
} from '#modules/test-instruction-files/main'
import {listenLocally} from '#modules/test-proxy/main'
import {fakeStore} from '#modules/test-store/main'
import {query} from '@anthropic-ai/claude-agent-sdk'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import {buffer} from 'node:stream/consumers'
import {describe, expect, it} from 'vitest'

import {createClaudeDriver, spawnClaude} from './main'

const program = process.env.UZ_LIVE_CLAUDE_PROGRAM ?? ''
const configDir = process.env.UZ_LIVE_CLAUDE_CONFIG ?? ''

/**
 * Passes every request on to Anthropic's API and keeps each Model request's
 * body.
 */
async function startRecordingApi() {
  const bodies: string[] = []

  async function handle(
    request: http.IncomingMessage,
    response: http.ServerResponse
  ) {
    const body = await buffer(request)

    if (
      request.method === 'POST' &&
      (request.url ?? '').startsWith('/v1/messages')
    ) {
      bodies.push(body.toString('utf8'))
    }

    const upstream = https.request(
      `https://api.anthropic.com${request.url ?? '/'}`,
      {
        method: request.method,
        headers: {...request.headers, host: 'api.anthropic.com'},
      },
      answered => {
        response.writeHead(answered.statusCode ?? 502, answered.headers)
        answered.pipe(response)
      }
    )

    upstream.on('error', () => response.destroy())
    upstream.end(body)
  }

  const server = http.createServer((request, response) => {
    void handle(request, response)
  })

  return {
    url: await listenLocally(server),
    bodies,
    close: () => server.close(),
  }
}

async function replyIn(
  workingCopy: string,
  text: string,
  apiUrl: string,
  settingSources?: Options['settingSources']
) {
  const idle = heldIdle()
  const exits: Promise<unknown>[] = []

  const driver = createClaudeDriver({
    store: fakeStore().client,
    query: settingSources
      ? params =>
          query({...params, options: {...params.options, settingSources}})
      : query,
    spawn: options => {
      const child = spawnClaude({
        ...options,
        env: {...options.env, ANTHROPIC_BASE_URL: apiUrl},
      })

      exits.push(
        new Promise(resolve => {
          child.on('exit', resolve)
        })
      )

      return child
    },
    whenIdle: idle.whenIdle,
  })

  const events: StartReplyEvent[] = await Array.fromAsync(
    driver.startReply({
      treeId: crypto.randomUUID(),
      replyId: crypto.randomUUID(),
      model: 'haiku',
      systemPrompt: 'You answer in as few words as you can.',
      prompt: {text, attachments: [], messageId: crypto.randomUUID()},
      vendorProgram: {
        program: {
          path: program,
          build: {url: 'https://x.test/', sha256: '', size: 0},
        },
        configDir,
      },
      workingCopy,
      session: null,
      thread: [],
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
      grants: [],
    })
  )

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  idle.pass()
  await Promise.all(exits)
}

describe.skipIf(!program || !configDir)('a live Claude', () => {
  it('[dep:claude-no-claude-md] sends the Model no CLAUDE.md from the Working copy, the git repository above it or a subfolder whose file it reads, all of which it sends with the project setting source', async () => {
    const {parent, workingCopy, plainFile} = foldersWithInstructions()
    const api = await startRecordingApi()
    const prompt = `Read ${plainFile} with your Read tool, then reply with only the word it holds.`

    async function sentUnder(settingSources?: Options['settingSources']) {
      const from = api.bodies.length
      await replyIn(workingCopy, prompt, api.url, settingSources)
      const sent = api.bodies.slice(from)

      // `claude` attaches a nested CLAUDE.md only after a read reaches the Model.
      expect(sent.some(body => body.includes(PLAIN_WORD))).toBe(true)

      return sent.join('\n')
    }

    try {
      const app = await sentUnder()
      const project = await sentUnder(['project'])

      expect(codeWordsIn(app)).toEqual([])
      expect(codeWordsIn(project)).toEqual([
        CODE_WORDS.parent,
        CODE_WORDS.workingCopy,
        CODE_WORDS.nested,
      ])
    } finally {
      api.close()
      fs.rmSync(parent, {recursive: true, force: true})
    }
  }, 300_000)
})
