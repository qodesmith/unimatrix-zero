import type {ClaudeCommand, LoginEvents} from './login'
import type {ClaudeSignInDeps} from './sign-in'
import type {AccountInfo, ModelInfo} from '@anthropic-ai/claude-agent-sdk'
import type {SignInRequest} from '@uz/contract/host'
import type {SignInUpdate} from '@uz/contract/providers'

import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {FAKE_CODE, FAKE_CODE_PAGE, FAKE_STATE, fakeClaude} from './fake-claude'
import {startLogin} from './login'
import {createClaudeSignIn} from './sign-in'

const request = {
  program: {
    path: '/data/vendor/claude/2.1.307/claude',
    build: {
      url: 'https://downloads.claude.ai/claude-code-releases/2.1.307/darwin-arm64/claude',
      sha256: 'a'.repeat(64),
      size: 1000,
    },
  },
  configDir: '/data/providers/claude',
}

const maxAccount: AccountInfo = {
  email: 'sam@example.com',
  subscriptionType: 'Claude Max',
}

function read(account: AccountInfo, models: ModelInfo[] = []) {
  return {account, models}
}

const haiku: ModelInfo = {
  value: 'haiku',
  displayName: 'Haiku 5.5',
  description: '',
}

let claude: Awaited<ReturnType<typeof fakeClaude>>

beforeEach(async () => {
  claude = await fakeClaude()
})

afterEach(async () => {
  await claude.cleanUp()
})

const HOST_ENV = {...process.env, ANTHROPIC_API_KEY: 'sk-ant-api'}

function answering(answer: 'yes' | 'no'): ClaudeSignInDeps['hostEnv'] {
  return async () => ({...HOST_ENV, FAKE_SIGN_IN_ANSWERS: answer})
}

function deps(overrides: Partial<ClaudeSignInDeps> = {}) {
  return {
    async *getProgramReady() {
      yield {receivedBytes: 1000, totalBytes: 1000}
    },
    commandFor: () => claude,
    startLogin: vi.fn<ClaudeSignInDeps['startLogin']>(startLogin),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
      read(maxAccount)
    ),
    signOut: vi.fn<ClaudeSignInDeps['signOut']>(async () => undefined),
    learnModels: vi.fn<ClaudeSignInDeps['learnModels']>(),
    hostEnv: async () => HOST_ENV,
    closeSessions: async () => undefined,
    reportUsage: vi.fn<ClaudeSignInDeps['reportUsage']>(),
    timeoutMs: 10_000,
    ...overrides,
  } satisfies ClaudeSignInDeps
}

type SignIn = ReturnType<typeof createClaudeSignIn>

async function connect(
  signIn: SignIn,
  react: (update: SignInUpdate) => void = () => undefined,
  asked: SignInRequest = request
) {
  const updates: SignInUpdate[] = []

  for await (const update of signIn.signIn(asked)) {
    updates.push(update)
    react(update)
  }

  return updates
}

function isStep(update: SignInUpdate, step: string) {
  return update.type === 'SIGN_IN_STEP' && update.step === step
}

it('downloads, signs in on Claude’s page and reads the plan', async () => {
  const used = deps({hostEnv: answering('yes')})

  const updates = await connect(createClaudeSignIn(used))

  expect(updates).toEqual([
    {type: 'SIGN_IN_STEP', step: 'get-ready'},
    {
      type: 'SIGN_IN_STEP',
      step: 'get-ready',
      progress: {receivedBytes: 1000, totalBytes: 1000},
    },
    {type: 'SIGN_IN_STEP', step: 'sign-in-page', url: FAKE_CODE_PAGE},
    {type: 'SIGN_IN_STEP', step: 'check-plan'},
    {
      type: 'SIGN_IN_FINISHED',
      outcome: 'connected',
      account: {email: 'sam@example.com', plan: 'Max'},
    },
  ])
})

it('learns the Models the account read at connect listed', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
      read(maxAccount, [haiku])
    ),
  })

  const updates = await connect(createClaudeSignIn(used))

  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
  expect(used.learnModels).toHaveBeenCalledOnce()
  expect(used.learnModels).toHaveBeenCalledWith([haiku])
})

it('runs claude in its own folder, with no key that outranks the subscription', async () => {
  const login = vi.fn<ClaudeSignInDeps['startLogin']>(startLogin)

  const account = vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
    read(maxAccount)
  )

  await connect(
    createClaudeSignIn(
      deps({
        hostEnv: answering('yes'),
        startLogin: login,
        readAccount: account,
      })
    )
  )

  const [, loginEnv] = login.mock.calls[0] ?? []
  const [session] = account.mock.calls[0] ?? []

  for (const env of [loginEnv, session?.env]) {
    expect(env).toMatchObject({
      CLAUDE_CONFIG_DIR: '/data/providers/claude',
      DISABLE_UPDATES: '1',
    })
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY')
  }

  expect(session).toMatchObject({
    program: request.program.path,
    cwd: '/data/providers/claude',
  })
})

it('starts the login and the plan read in the host’s environment for the request’s developer folder', async () => {
  const login = vi.fn<ClaudeSignInDeps['startLogin']>(startLogin)

  const account = vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
    read(maxAccount)
  )

  const hostEnv = vi.fn<ClaudeSignInDeps['hostEnv']>(
    async ({developerDir}) => ({
      ...HOST_ENV,
      FAKE_SIGN_IN_ANSWERS: 'yes',
      DEVELOPER_DIR: `${developerDir ?? ''}/named`,
    })
  )

  await connect(
    createClaudeSignIn(
      deps({hostEnv, startLogin: login, readAccount: account})
    ),
    undefined,
    {...request, developerDir: '/data/developer'}
  )

  const [, loginEnv] = login.mock.calls[0] ?? []
  const [session] = account.mock.calls[0] ?? []

  expect(loginEnv?.DEVELOPER_DIR).toBe('/data/developer/named')
  expect(session?.env.DEVELOPER_DIR).toBe('/data/developer/named')
})

it('reads usage with the plan, and tells it once connected', async () => {
  const usage = {answer: {rate_limits: null}}
  const told: string[] = []

  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () => ({
      ...read(maxAccount),
      usage,
    })),
    reportUsage: vi.fn<ClaudeSignInDeps['reportUsage']>(() => {
      told.push('usage')
    }),
  })

  await connect(createClaudeSignIn(used), update => {
    if (update.type === 'SIGN_IN_FINISHED') told.push(update.outcome)
  })

  expect(used.readAccount).toHaveBeenCalledWith(
    expect.objectContaining({readUsage: true})
  )
  expect(used.reportUsage).toHaveBeenCalledWith(usage)
  expect(told).toEqual(['connected', 'usage'])
})

it('connects when the usage read at connect failed', async () => {
  const used = deps({hostEnv: answering('yes')})

  const updates = await connect(createClaudeSignIn(used))

  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
  expect(used.reportUsage).not.toHaveBeenCalled()
})

it('tells no usage for an account it refuses', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () => ({
      ...read({subscriptionType: 'Claude API'}),
      usage: {answer: {rate_limits: null}},
    })),
  })

  await connect(createClaudeSignIn(used))

  expect(used.reportUsage).not.toHaveBeenCalled()
})

it('closes the warm `claude`s as the sign-in starts, and reads the plan only once they have ended', async () => {
  const ending = Promise.withResolvers<undefined>()
  let ended = false
  const readWhileClosing: boolean[] = []

  const closeSessions = vi.fn<ClaudeSignInDeps['closeSessions']>(async () => {
    await ending.promise
    ended = true
  })

  const used = deps({
    hostEnv: answering('yes'),
    closeSessions,
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () => {
      readWhileClosing.push(!ended)

      return read(maxAccount)
    }),
  })

  let closesAtPage = 0

  const updates = await connect(createClaudeSignIn(used), update => {
    if (isStep(update, 'sign-in-page')) {
      closesAtPage = closeSessions.mock.calls.length
    }

    if (isStep(update, 'check-plan')) {
      setTimeout(() => ending.resolve(undefined), 0)
    }
  })

  expect(closesAtPage).toBe(1)
  expect(readWhileClosing).toEqual([false])
  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
})

it('takes the code from the page opened again', async () => {
  const signIn = createClaudeSignIn(deps())
  let submitted = false

  const updates = await connect(signIn, update => {
    if (isStep(update, 'sign-in-page')) signIn.signInPageOpened()

    if (isStep(update, 'paste-code') && !submitted) {
      submitted = true
      signIn.submitSignInCode(` ${FAKE_CODE}\n`)
    }
  })

  expect(updates.filter(update => isStep(update, 'paste-code'))).toEqual([
    {type: 'SIGN_IN_STEP', step: 'paste-code', url: FAKE_CODE_PAGE},
  ])
  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
})

it('flags a code from another sign-in without sending it', async () => {
  const used = deps()
  const signIn = createClaudeSignIn(used)
  let pasted = 0

  const updates = await connect(signIn, update => {
    if (isStep(update, 'sign-in-page')) signIn.signInPageOpened()

    if (isStep(update, 'paste-code')) {
      pasted += 1
      signIn.submitSignInCode(pasted === 1 ? 'the-code#other-state' : FAKE_CODE)
    }
  })

  expect(updates.filter(update => isStep(update, 'paste-code'))).toEqual([
    {type: 'SIGN_IN_STEP', step: 'paste-code', url: FAKE_CODE_PAGE},
    {
      type: 'SIGN_IN_STEP',
      step: 'paste-code',
      url: FAKE_CODE_PAGE,
      wrongCode: true,
    },
  ])
  expect(used.startLogin).toHaveBeenCalledTimes(1)
  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
})

it('starts a new sign-in when Claude refuses the code', async () => {
  const used = deps()
  const signIn = createClaudeSignIn(used)
  let pasted = 0

  const updates = await connect(signIn, update => {
    if (isStep(update, 'sign-in-page')) signIn.signInPageOpened()

    if (
      update.type === 'SIGN_IN_STEP' &&
      update.url &&
      isStep(update, 'paste-code')
    ) {
      pasted += 1
      signIn.submitSignInCode(
        pasted === 1 ? `expired#${FAKE_STATE}` : FAKE_CODE
      )
    }
  })

  expect(used.startLogin).toHaveBeenCalledTimes(2)
  expect(updates.filter(update => isStep(update, 'paste-code'))).toEqual([
    {type: 'SIGN_IN_STEP', step: 'paste-code', url: FAKE_CODE_PAGE},
    {type: 'SIGN_IN_STEP', step: 'paste-code', wrongCode: true},
    {
      type: 'SIGN_IN_STEP',
      step: 'paste-code',
      url: FAKE_CODE_PAGE,
      wrongCode: true,
    },
  ])
  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
})

it('never shows the page of a login replaced after Claude refused its code', async () => {
  const logins: LoginEvents[] = []

  const signIn = createClaudeSignIn(
    deps({
      startLogin: (command, env, events) => {
        logins.push(events)

        return startLogin(command, env, events)
      },
    })
  )

  const onPage = [
    () => signIn.submitSignInCode(`expired#${FAKE_STATE}`),
    () => signIn.submitSignInCode(FAKE_CODE),
  ]

  const updates = await connect(signIn, update => {
    if (isStep(update, 'sign-in-page')) signIn.signInPageOpened()

    if (update.type === 'SIGN_IN_STEP' && update.wrongCode && !update.url) {
      logins[0]?.onUrl('https://claude.com/cai/oauth/authorize?state=replaced')
    }

    if (
      update.type === 'SIGN_IN_STEP' &&
      update.url &&
      isStep(update, 'paste-code')
    ) {
      onPage.shift()?.()
    }
  })

  expect(updates.filter(update => isStep(update, 'paste-code'))).toEqual([
    {type: 'SIGN_IN_STEP', step: 'paste-code', url: FAKE_CODE_PAGE},
    {type: 'SIGN_IN_STEP', step: 'paste-code', wrongCode: true},
    {
      type: 'SIGN_IN_STEP',
      step: 'paste-code',
      url: FAKE_CODE_PAGE,
      wrongCode: true,
    },
  ])
  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
})

it('stops flagging the refused code once the new page is opened', async () => {
  const signIn = createClaudeSignIn(deps())

  const onPage = [
    () => signIn.submitSignInCode(`expired#${FAKE_STATE}`),
    () => signIn.signInPageOpened(),
    () => signIn.submitSignInCode(FAKE_CODE),
  ]

  const updates = await connect(signIn, update => {
    if (isStep(update, 'sign-in-page')) signIn.signInPageOpened()

    if (
      update.type === 'SIGN_IN_STEP' &&
      update.url &&
      isStep(update, 'paste-code')
    ) {
      onPage.shift()?.()
    }
  })

  expect(updates.filter(update => isStep(update, 'paste-code'))).toEqual([
    {type: 'SIGN_IN_STEP', step: 'paste-code', url: FAKE_CODE_PAGE},
    {type: 'SIGN_IN_STEP', step: 'paste-code', wrongCode: true},
    {
      type: 'SIGN_IN_STEP',
      step: 'paste-code',
      url: FAKE_CODE_PAGE,
      wrongCode: true,
    },
    {type: 'SIGN_IN_STEP', step: 'paste-code', url: FAKE_CODE_PAGE},
  ])
  expect(updates.at(-1)).toMatchObject({outcome: 'connected'})
})

it('fails with one plain reason when the download fails', async () => {
  const used = deps({
    // oxlint-disable-next-line require-yield -- offline before the first byte
    async *getProgramReady() {
      throw new TypeError('fetch failed')
    },
  })

  const updates = await connect(createClaudeSignIn(used))

  expect(updates.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'failed',
    failure: {reason: 'download-failed', message: 'fetch failed'},
  })
  expect(used.startLogin).not.toHaveBeenCalled()
})

it('stops the download when the user cancels', async () => {
  const signals: AbortSignal[] = []

  const signIn = createClaudeSignIn(
    deps({
      async *getProgramReady(_target, {signal}) {
        signals.push(signal)
        yield {receivedBytes: 0, totalBytes: 1000}
      },
    })
  )

  await connect(signIn, update => {
    if (update.type === 'SIGN_IN_STEP' && update.progress) signIn.cancelSignIn()
  })

  expect(signals.map(signal => signal.aborted)).toEqual([true])
})

function watchedLogin() {
  const login = {ended: false}

  function start(
    command: ClaudeCommand,
    env: Record<string, string>,
    events: LoginEvents
  ) {
    return startLogin(command, env, {
      ...events,
      onExit: (code, output) => {
        login.ended = true
        events.onExit(code, output)
      },
    })
  }

  return {login, start}
}

it('cancels on the sign-in page, ending claude auth login', async () => {
  const {login, start} = watchedLogin()
  const signIn = createClaudeSignIn(deps({startLogin: start}))

  const updates = await connect(signIn, update => {
    if (isStep(update, 'sign-in-page')) signIn.cancelSignIn()
  })

  expect(updates.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'canceled',
  })
  await expect.poll(() => login.ended).toBe(true)
})

it('cancels while the plan is read, even for a free account', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
      read({
        email: 'sam@example.com',
        subscriptionType: 'Claude API',
      })
    ),
  })

  const signIn = createClaudeSignIn(used)

  const updates = await connect(signIn, update => {
    if (isStep(update, 'check-plan')) signIn.cancelSignIn()
  })

  expect(used.readAccount).toHaveBeenCalledOnce()
  expect(used.signOut).not.toHaveBeenCalled()
  expect(updates.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'canceled',
  })
})

it('fails when Claude’s page is declined', async () => {
  const used = deps({hostEnv: answering('no')})

  const updates = await connect(createClaudeSignIn(used))

  expect(updates.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'failed',
    failure: {reason: 'no-answer', message: 'Login failed: access_denied'},
  })
})

it('gives up when Claude’s page never answers, ending claude auth login', async () => {
  const {login, start} = watchedLogin()

  const updates = await connect(
    createClaudeSignIn(deps({startLogin: start, timeoutMs: 50}))
  )

  expect(updates.at(-1)).toMatchObject({
    outcome: 'failed',
    failure: {reason: 'no-answer'},
  })
  await expect.poll(() => login.ended).toBe(true)
})

it('signs a free account out again and refuses it', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
      read({email: 'sam@example.com', subscriptionType: 'Claude API'}, [haiku])
    ),
  })

  const updates = await connect(createClaudeSignIn(used))

  expect(used.learnModels).not.toHaveBeenCalled()
  expect(used.signOut).toHaveBeenCalledOnce()
  expect(updates.at(-1)).toMatchObject({
    outcome: 'failed',
    failure: {reason: 'plan-refused'},
  })
})

it('still refuses a free account when signing it out fails', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
      read({
        subscriptionType: 'Claude API',
      })
    ),
    signOut: vi.fn<ClaudeSignInDeps['signOut']>(async () => {
      throw new Error('claude auth logout exited with 1')
    }),
  })

  const updates = await connect(createClaudeSignIn(used))

  expect(updates.at(-1)).toMatchObject({failure: {reason: 'plan-refused'}})
})

it('keeps an account whose plan isn’t reported, saying it wasn’t read', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () =>
      read({
        email: 'sam@example.com',
      })
    ),
  })

  const updates = await connect(createClaudeSignIn(used))

  expect(used.signOut).not.toHaveBeenCalled()
  expect(updates.at(-1)).toMatchObject({
    outcome: 'failed',
    failure: {
      reason: 'failed',
      message: 'Couldn’t check your Claude plan. Try again.',
    },
  })
})

it('says so in plain words when the plan can’t be read', async () => {
  const used = deps({
    hostEnv: answering('yes'),
    readAccount: vi.fn<ClaudeSignInDeps['readAccount']>(async () => {
      throw new Error('Claude Code process exited with code 1')
    }),
  })

  const updates = await connect(createClaudeSignIn(used))

  expect(updates.at(-1)).toEqual({
    type: 'SIGN_IN_FINISHED',
    outcome: 'failed',
    failure: {
      reason: 'failed',
      message: 'Couldn’t check your Claude plan. Try again.',
    },
  })
})
