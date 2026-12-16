import type {ContentEvent, Ending, ReplyRun} from '#modules/reply-runs/main'
import type {
  OneShotRequest,
  ProviderDriver,
  ReplyRequest,
} from '@uz/contract/host'
import type {
  Capabilities,
  Model,
  SandboxAvailability,
} from '@uz/contract/providers'
import type {RunFailure} from '@uz/contract/turns'

import {createReplyRuns} from '#modules/reply-runs/main'
import {createProbeFeed} from '#modules/sandbox/main'
import {PROVIDER_CAPABILITIES} from '@uz/contract/provider-capabilities'
import {randomUUID} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

import {createFakeSignIn} from './sign-in'
import {createFakeUsage} from './usage'

const THINKING = `The user wants to see the fake Provider at work. I'll open with a line about the stream, look something up with the search tool, then close with code, math, a diagram and a picture.`

const THINKING_AFTER_TOOL = `The search answered with three results. Time to close with the list, the code, the math, the diagram and the picture.`

const OPENING = `Here is a **canned** Reply from the fake Provider. It streams word by word, the way a real one would, so the whole path from the Provider host to the window can be tried without an account.

Let me look something up first.

`

const CLOSING = `Found it. A few things worth knowing:

- Every word you see was saved by main before it reached this window.
- Reloading mid-stream picks up exactly where the Reply was.
- A Prompt containing \`/fail\` fails partway; \`/hang\` stops sending until the Reply is stopped.
- A Prompt containing \`/signed-out\` fails as if the sign-in expired, and signing in again brings the Provider back; \`/wont-start\` fails as if its program won't start.
- A Prompt containing \`/limit\` is refused at once, as if the Provider's 5-hour limit were reached until 2 h 10 min from now.
- A Prompt containing \`/outside\` shows an edit outside the Tree's files, marked not versioned. No file is touched.

\`\`\`ts
const answer = 42
\`\`\`

Compound growth is $$A = P(1 + r)^n$$, or spelled out:

$$
A = P \\left(1 + \\frac{r}{n}\\right)^{nt}
$$

\`\`\`mermaid
flowchart LR
  Prompt --> Host --> Main --> Window
\`\`\`

![The Reply's path, as a picture](https://example.com/fake-reply-path.png)

That's the end of the fake Reply.`

const SUMMARY = `**A canned summary** from the fake Provider. It streams word by word, the way a real Summary would, so the panel can be tried without an account.

- The conversation covered a fake Prompt and a fake Reply.
- Nothing in it was decided, since nothing in it was real.

A Prompt containing \`/fail\` fails partway; \`/hang\` stops sending until the Summary is stopped.`

const WORDS_BEFORE_TROUBLE = 12

const FAKE_MODELS: Model[] = [
  {
    id: 'fake',
    name: 'Fake model',
    isDefault: true,
    resolvesTo: null,
    needsAppUpdate: false,
  },
  {
    id: 'fake-pro',
    name: 'Fake model Pro',
    isDefault: false,
    resolvesTo: null,
    needsAppUpdate: false,
  },
]

/** Words with the whitespace after them, so the deltas join back exactly. */
function words(text: string): string[] {
  return text.match(/\S+\s*/g) ?? []
}

async function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    // A zero-delay timer still waits ~15ms on Windows, once per word.
    if (ms === 0 || signal.aborted) {
      resolve()

      return
    }

    const timer = setTimeout(done, ms)

    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }

    signal.addEventListener('abort', done)
  })
}

type Behavior = 'complete' | 'fail' | 'hang' | 'signed-out'

const WONT_START: RunFailure = {
  code: 'program-wont-start',
  message: 'The fake Provider’s program won’t start on purpose.',
}

const SIGNED_OUT: RunFailure = {
  code: 'signed-out',
  message: 'The fake Provider is signed out.',
}

function behaviorOf(prompt: string): Behavior {
  if (prompt.includes('/signed-out')) return 'signed-out'

  if (prompt.includes('/fail')) return 'fail'

  if (prompt.includes('/hang')) return 'hang'

  return 'complete'
}

function failureAtOnce(signedOut: boolean, prompt: string) {
  if (signedOut) return SIGNED_OUT

  return prompt.includes('/wont-start') ? WONT_START : null
}

function limitReached(resetsAt: string): RunFailure {
  return {
    code: 'limit-reached',
    message: 'The fake Provider’s limit is reached on purpose.',
    resetsAt,
  }
}

interface FakeDriverOptions {
  delayMs?: number
  signInAnswerMs?: number | null
  capabilities?: Capabilities
  sandbox?: SandboxAvailability
}

export function createFakeDriver({
  delayMs = 40,
  signInAnswerMs = 3000,
  capabilities = PROVIDER_CAPABILITIES.claude,
  sandbox = {available: true},
}: FakeDriverOptions = {}): ProviderDriver {
  const probed = createProbeFeed(async () => sandbox)
  const usage = createFakeUsage()
  let signedOut = false

  async function runOneShot(
    request: OneShotRequest,
    signal: AbortSignal,
    onText: (delta: string) => void = () => undefined
  ) {
    if (!request.stream) return 'A fake one-shot answer.'

    const behavior = behaviorOf(request.prompt)
    const all = words(SUMMARY)

    for (const word of all.slice(
      0,
      behavior === 'complete' ? undefined : WORDS_BEFORE_TROUBLE
    )) {
      await sleep(delayMs, signal)

      if (signal.aborted) throw new Error('The fake Provider stopped.')

      onText(word)
    }

    if (behavior === 'fail') {
      throw new Error('The fake Provider failed on purpose.')
    }

    if (behavior === 'hang') {
      if (!signal.aborted) {
        await new Promise(resolve => {
          signal.addEventListener('abort', resolve, {once: true})
        })
      }

      throw new Error('The fake Provider stopped.')
    }

    return SUMMARY
  }

  async function* write(
    request: ReplyRequest,
    run: ReplyRun
  ): AsyncGenerator<ContentEvent, Ending> {
    const {treeId, replyId} = request
    const ids = {treeId, replyId}
    const controller = new AbortController()
    const {signal} = controller
    const behavior = behaviorOf(request.prompt.text)
    let written = 0

    run.stoppable(async () => controller.abort())

    const stopped: Ending = {
      finished: {...ids, type: 'RUN_FINISHED', status: 'stopped'},
    }

    function failed(failure: RunFailure): Ending {
      return {
        finished: {...ids, type: 'RUN_FINISHED', status: 'failed', failure},
      }
    }

    const failedAtOnce = failureAtOnce(signedOut, request.prompt.text)

    if (failedAtOnce) return failed(failedAtOnce)

    if (request.prompt.text.includes('/limit')) {
      return failed(limitReached(usage.reportLimitReached()))
    }

    async function* streamWords(
      type: 'TEXT_DELTA' | 'REASONING_DELTA',
      text: string,
      limit?: number
    ): AsyncGenerator<ContentEvent, boolean> {
      for (const word of words(text).slice(0, limit)) {
        await sleep(delayMs, signal)

        if (signal.aborted) return false

        yield {...ids, type, delta: word}

        if (type === 'TEXT_DELTA') written += 1
      }

      return true
    }

    if (!(yield* streamWords('REASONING_DELTA', THINKING))) return stopped

    const opened = yield* streamWords(
      'TEXT_DELTA',
      OPENING,
      behavior === 'complete' ? undefined : WORDS_BEFORE_TROUBLE
    )

    if (!opened) return stopped

    if (behavior === 'fail') {
      return {
        finished: {
          ...ids,
          type: 'RUN_FINISHED',
          status: 'failed',
          failure: {
            code: 'fake-failure',
            message: 'The fake Provider failed on purpose.',
          },
        },
      }
    }

    if (behavior === 'signed-out') {
      return {
        finished: {
          ...ids,
          type: 'RUN_FINISHED',
          status: 'failed',
          failure: {
            code: 'signed-out',
            message: 'The fake Provider’s sign-in expired on purpose.',
          },
        },
      }
    }

    if (behavior === 'hang') {
      if (!signal.aborted) {
        await new Promise(resolve => {
          signal.addEventListener('abort', resolve, {once: true})
        })
      }

      return stopped
    }

    const toolCallId = randomUUID()
    const toolCall = {...ids, toolCallId}

    yield {...toolCall, type: 'TOOL_CALL_START', toolName: 'search'}
    yield {
      ...toolCall,
      type: 'TOOL_CALL_ARGS',
      delta: JSON.stringify({query: request.prompt.text.slice(0, 80)}),
    }
    yield {...toolCall, type: 'TOOL_CALL_END'}
    await sleep(delayMs * 10, signal)
    yield {
      ...toolCall,
      type: 'TOOL_RESULT',
      content: 'Three canned results.',
      isError: false,
    }

    if (request.prompt.text.includes('/outside')) {
      const edit = {...ids, toolCallId: randomUUID()}
      const file = path.join(os.homedir(), '.zshrc')

      yield {...edit, type: 'TOOL_CALL_START', toolName: 'Write'}
      yield {
        ...edit,
        type: 'TOOL_CALL_ARGS',
        delta: JSON.stringify({file_path: file, content: 'export FAKE=1\n'}),
      }
      yield {...edit, type: 'TOOL_CALL_NOT_VERSIONED', paths: [file]}
      yield {
        ...edit,
        type: 'TOOL_RESULT',
        content: 'A canned edit: nothing was written.',
        isError: false,
      }
    }

    if (!(yield* streamWords('REASONING_DELTA', THINKING_AFTER_TOOL))) {
      return stopped
    }

    if (!(yield* streamWords('TEXT_DELTA', CLOSING))) return stopped

    const inputTokens = words(request.prompt.text).length
    yield {
      ...ids,
      type: 'TOKENS',
      inputTokens,
      outputTokens: written,
      contextSize: inputTokens + written,
      contextWindow: 200_000,
    }

    return {
      finished: {...ids, type: 'RUN_FINISHED', status: 'complete'},
      recorded: {
        ...ids,
        type: 'REPLY_RECORDED',
        model: request.model,
        session: {
          sessionId:
            request.session && request.session.type !== 'fork'
              ? request.session.sessionId
              : randomUUID(),
          messageId: randomUUID(),
        },
      },
    }
  }

  return {
    capabilities,
    readConnection: async () => ({
      status: 'signed-in',
      account: {email: 'fake@example.com', plan: 'Fake'},
    }),
    listModels: async () => FAKE_MODELS,
    onModelsChanged: () => undefined,
    ...probed,
    smallestModel: async () => 'fake-small',
    ...usage.driven,
    ...createFakeSignIn({
      delayMs,
      answerMs: signInAnswerMs,
      onConnected: () => {
        signedOut = false
      },
    }),
    signOut: async () => {
      signedOut = true
    },
    ...createReplyRuns(write),
    answerApproval: async () => undefined,
    forkSession: async () => ({sessionId: randomUUID(), messageId: null}),
    cutSession: async () => true,
    deleteSessions: async () => undefined,
    forgetSessions: async () => undefined,
    runOneShot,
    mcpSignIn: async () => undefined,
    checkMcpServers: async () => undefined,
    onMcpServerStatus: () => undefined,
  }
}
