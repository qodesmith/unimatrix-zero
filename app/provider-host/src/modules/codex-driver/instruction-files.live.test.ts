/** Needs a real plan and the env `bun run provider-checks` sets. */
import type {StartReplyEvent} from '@uz/contract/host'

import {heldIdle} from '#modules/test-idle/main'
import {
  CODE_WORDS,
  codeWordsIn,
  foldersWithInstructions,
} from '#modules/test-instruction-files/main'
import {listenLocally} from '#modules/test-proxy/main'
import {fakeStore} from '#modules/test-store/main'
import {withEmptyHome} from '#modules/test-user-home/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {once} from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {buffer} from 'node:stream/consumers'
import zlib from 'node:zlib'
import {describe, expect, it} from 'vitest'
import {z} from 'zod'

import {createCodexDriver, spawnCodex} from './main'

const folder = process.env.UZ_LIVE_CODEX_PROGRAM
const signedIn = process.env.UZ_LIVE_CODEX_HOME

const MODEL = 'gpt-6.1-sol'

const ModelsCache = z.looseObject({
  etag: z.string().optional(),
  models: z.array(z.unknown()),
})

function homeFrom(source: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-live-codex-'))
  fs.copyFileSync(path.join(source, 'auth.json'), path.join(home, 'auth.json'))

  return home
}

function decoded(request: http.IncomingMessage, body: Buffer) {
  return request.headers['content-encoding'] === 'zstd'
    ? zlib.zstdDecompressSync(body)
    : body
}

function answeredOk(response: http.ServerResponse) {
  const id = `resp_stand_in_${crypto.randomUUID()}`

  const events = [
    {type: 'response.created', response: {id}},
    {
      type: 'response.output_item.done',
      item: {
        type: 'message',
        role: 'assistant',
        id: `msg_${id}`,
        content: [{type: 'output_text', text: 'ok'}],
      },
    },
    {
      type: 'response.completed',
      response: {
        id,
        usage: {
          input_tokens: 0,
          input_tokens_details: null,
          output_tokens: 0,
          output_tokens_details: null,
          total_tokens: 0,
        },
      },
    },
  ]

  response.writeHead(200, {'content-type': 'text/event-stream'})
  response.end(
    events
      .map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      .join('')
  )
}

// Codex learns the Model's tools from `/models`, so serve the signed-in home's cached list.
async function startRecordingApi(source: string) {
  const {etag = 'stand-in', models} = ModelsCache.parse(
    JSON.parse(fs.readFileSync(path.join(source, 'models_cache.json'), 'utf8'))
  )

  const bodies: string[] = []

  async function handle(
    request: http.IncomingMessage,
    response: http.ServerResponse
  ) {
    const body = decoded(request, await buffer(request))

    if (request.method === 'POST' && request.url?.endsWith('/responses')) {
      bodies.push(body.toString('utf8'))
      answeredOk(response)

      return
    }

    if (request.method === 'GET' && request.url?.includes('/models')) {
      response.writeHead(200, {'content-type': 'application/json', etag})
      response.end(JSON.stringify({models}))

      return
    }

    response.writeHead(404).end()
  }

  const api = http.createServer((request, response) => {
    void handle(request, response)
  })

  // Refusing the WebSocket upgrade makes Codex send its requests over HTTP.
  api.on('upgrade', (_request, socket) =>
    socket.end('HTTP/1.1 426 Upgrade Required\r\n\r\n')
  )

  const url = await listenLocally(api)

  return {
    args: [
      '-c',
      `openai_base_url="${url}/v1"`,
      '-c',
      `chatgpt_base_url="${url}/backend-api/"`,
    ],
    bodies,
    close() {
      api.close()
    },
  }
}

function withoutConfig(args: string[], dropped: string[]) {
  return args.filter(
    (arg, at) =>
      !dropped.includes(arg) &&
      !(arg === '-c' && dropped.includes(args[at + 1] ?? ''))
  )
}

async function replyIn(
  workingCopy: string,
  {
    program,
    home,
    args,
    dropArgs,
  }: Record<'program' | 'home', string> & Record<'args' | 'dropArgs', string[]>
) {
  const idle = heldIdle()
  const exits: Promise<unknown>[] = []

  const driver = createCodexDriver({
    store: fakeStore().client,
    spawn: (command, options) => {
      const child = spawnCodex(
        {...command, args: withoutConfig(command.args, dropArgs)},
        options
      )

      exits.push(once(child, 'exit').catch(() => undefined))

      return child
    },
    commandFor: command => ({command, args}),
    env: withEmptyHome(),
    whenIdle: idle.whenIdle,
  })

  const events: StartReplyEvent[] = await Array.fromAsync(
    driver.startReply({
      treeId: crypto.randomUUID(),
      replyId: crypto.randomUUID(),
      model: MODEL,
      systemPrompt: 'You answer in as few words as you can.',
      prompt: {
        text: 'Say hi.',
        attachments: [],
        messageId: crypto.randomUUID(),
      },
      vendorProgram: {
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
      },
      workingCopy,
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

  expect(events.at(-1)).toMatchObject({status: 'complete'})

  idle.pass()
  await Promise.all(exits)
}

describe.skipIf(!folder || !signedIn)('a live ChatGPT', () => {
  it('[dep:codex-no-project-docs] sends the Model no AGENTS.md from the Working copy or the git repository above it, which it sends once project_doc_max_bytes=0 is dropped', async () => {
    if (!folder || !signedIn) return

    const {parent, workingCopy} = foldersWithInstructions()
    const api = await startRecordingApi(signedIn)
    const homes = [homeFrom(signedIn), homeFrom(signedIn)]

    async function sentUnder(home: string, dropArgs: string[]) {
      const from = api.bodies.length
      await replyIn(workingCopy, {
        program: folder ?? '',
        home,
        args: api.args,
        dropArgs,
      })

      const sent = api.bodies.slice(from)

      expect(sent.length).toBeGreaterThan(0)

      return sent.join('\n')
    }

    try {
      const app = await sentUnder(homes[0] ?? '', [])

      const walked = await sentUnder(homes[1] ?? '', [
        'project_doc_max_bytes=0',
      ])

      expect(codeWordsIn(app)).toEqual([])
      expect(codeWordsIn(walked)).toEqual([
        CODE_WORDS.parent,
        CODE_WORDS.workingCopy,
      ])
    } finally {
      api.close()

      for (const made of [parent, ...homes])
        fs.rmSync(made, {recursive: true, force: true})
    }
  }, 180_000)
})
