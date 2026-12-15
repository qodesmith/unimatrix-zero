import type {PermissionMode} from '@uz/contract/permissions'
import type {CompactionSettings} from '@uz/contract/settings'

import {idleFor} from '#modules/idle/main'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {createWarmSessions} from './warm'

const DEFAULTS: CompactionSettings = {auto: true, threshold: null}

const FULL_ACCESS: PermissionMode = 'full-access'

function session(sessionId: string, messageId: string, model = 'haiku') {
  return {
    sessionId,
    messageId,
    model,
    compactionSettings: DEFAULTS,
    permissionMode: FULL_ACCESS,
    systemPrompt: '',
    mcpServers: [],
    skills: [],
    tools: DEFAULT_TREE_TOOLS,
    closed: false,
    async close() {
      this.closed = true
    },
    async abort() {
      this.closed = true
    },
  }
}

function warmSessions(max: number) {
  return createWarmSessions({
    whenIdle: idleFor(1000),
    max,
    resolveModel: id => id,
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

it('gives back the idle session standing at that Reply', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        compactionSettings: DEFAULTS,
        permissionMode: FULL_ACCESS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBe(one)
  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        compactionSettings: DEFAULTS,
        permissionMode: FULL_ACCESS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBeNull()
})

it('closes one standing elsewhere in the session instead of giving it back', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm2')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        compactionSettings: DEFAULTS,
        permissionMode: FULL_ACCESS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it('closes one on another Model instead of giving it back', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1', 'haiku')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'sonnet',
        compactionSettings: DEFAULTS,
        permissionMode: FULL_ACCESS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it('closes one started with other Compaction Settings instead of giving it back', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        compactionSettings: {auto: true, threshold: 150_000},
        permissionMode: FULL_ACCESS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it('closes one started with automatic Compaction on when the Reply has it off', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        compactionSettings: {auto: false, threshold: null},
        permissionMode: FULL_ACCESS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
})

it('closes one started under another System prompt instead of giving it back', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        compactionSettings: DEFAULTS,
        permissionMode: FULL_ACCESS,
        systemPrompt: 'Be brief.',
        tools: DEFAULT_TREE_TOOLS,
        mcpServers: [],
        skills: [],
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it.each([
  ['web search', {webSearch: false}],
  ['Subagents', {subagents: false}],
])(
  'closes one started with %s set otherwise instead of giving it back',
  (_, changed) => {
    const warm = warmSessions(6)
    const one = session('s1', 'm1')
    warm.add(one)
    warm.release(one)

    expect(
      warm.claim(
        {sessionId: 's1', messageId: 'm1'},
        {
          model: 'haiku',
          compactionSettings: DEFAULTS,
          permissionMode: FULL_ACCESS,
          systemPrompt: '',
          mcpServers: [],
          skills: [],
          tools: {...DEFAULT_TREE_TOOLS, ...changed},
        }
      )
    ).toBeNull()
    expect(one.closed).toBe(true)
    expect(warm.size).toBe(0)
  }
)

it('closes one started under another Permission mode instead of giving it back', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        model: 'haiku',
        permissionMode: 'supervised',
        compactionSettings: DEFAULTS,
        systemPrompt: '',
        mcpServers: [],
        skills: [],
        tools: DEFAULT_TREE_TOOLS,
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(warm.size).toBe(0)
})

const FAKE_SERVER = {
  id: 'fake-tools',
  transport: {
    type: 'stdio' as const,
    command: '/bin/node',
    args: ['server.js'],
    env: {ONE: '1', TWO: '2'},
  },
}

it('closes one started with other MCP servers instead of giving it back, and gives back one with the same servers listed in another order', () => {
  const warm = warmSessions(6)
  const one = {...session('s1', 'm1'), mcpServers: [FAKE_SERVER]}
  warm.add(one)
  warm.release(one)

  const sameServers = {
    model: 'haiku',
    compactionSettings: DEFAULTS,
    permissionMode: FULL_ACCESS,
    systemPrompt: '',
    tools: DEFAULT_TREE_TOOLS,
    skills: [],
    mcpServers: [
      {
        ...FAKE_SERVER,
        transport: {...FAKE_SERVER.transport, env: {TWO: '2', ONE: '1'}},
      },
    ],
  }

  expect(warm.claim({sessionId: 's1', messageId: 'm1'}, sameServers)).toBe(one)

  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {
        ...sameServers,
        mcpServers: [
          {
            ...FAKE_SERVER,
            transport: {...FAKE_SERVER.transport, args: ['other.js']},
          },
        ],
      }
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it('closes one started with other Skills, or a Skill under another Plugin’s name, instead of giving it back, and gives back one with the same Skills listed in another order', () => {
  const warm = warmSessions(6)
  const alpha = {name: 'alpha', folder: '/skills/alpha', namespace: null}
  const beta = {name: 'beta', folder: '/skills/beta', namespace: null}
  const one = {...session('s1', 'm1'), skills: [alpha, beta]}
  const two = {...session('s2', 'm2'), skills: [alpha]}
  warm.add(one)
  warm.release(one)
  warm.add(two)
  warm.release(two)

  const sameSkills = {
    model: 'haiku',
    compactionSettings: DEFAULTS,
    permissionMode: FULL_ACCESS,
    systemPrompt: '',
    tools: DEFAULT_TREE_TOOLS,
    mcpServers: [],
    skills: [beta, alpha],
  }

  expect(warm.claim({sessionId: 's1', messageId: 'm1'}, sameSkills)).toBe(one)

  warm.release(one)

  expect(
    warm.claim(
      {sessionId: 's1', messageId: 'm1'},
      {...sameSkills, skills: [alpha, {...beta, folder: '/other/beta'}]}
    )
  ).toBeNull()
  expect(
    warm.claim(
      {sessionId: 's2', messageId: 'm2'},
      {...sameSkills, skills: [{...alpha, namespace: 'kit'}]}
    )
  ).toBeNull()
  expect(one.closed).toBe(true)
  expect(two.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it('starts the idle wait over after each Reply', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)
  vi.advanceTimersByTime(900)

  warm.claim(
    {sessionId: 's1', messageId: 'm1'},
    {
      model: 'haiku',
      compactionSettings: DEFAULTS,
      permissionMode: FULL_ACCESS,
      systemPrompt: '',
      mcpServers: [],
      skills: [],
      tools: DEFAULT_TREE_TOOLS,
    }
  )
  vi.advanceTimersByTime(5000)
  expect(one.closed).toBe(false)

  warm.release(one)
  vi.advanceTimersByTime(1000)
  expect(one.closed).toBe(true)
})

it('never closes a session claimed after being released twice', () => {
  const warm = warmSessions(6)
  const one = session('s1', 'm1')
  warm.add(one)
  warm.release(one)
  vi.advanceTimersByTime(500)
  warm.release(one)

  warm.claim(
    {sessionId: 's1', messageId: 'm1'},
    {
      model: 'haiku',
      compactionSettings: DEFAULTS,
      permissionMode: FULL_ACCESS,
      systemPrompt: '',
      mcpServers: [],
      skills: [],
      tools: DEFAULT_TREE_TOOLS,
    }
  )
  vi.advanceTimersByTime(5000)

  expect(one.closed).toBe(false)
})

it('closes the longest idle when more than the most are open', () => {
  const warm = warmSessions(2)
  const one = session('s1', 'm')
  const two = session('s2', 'm')
  const three = session('s3', 'm')

  for (const each of [one, two]) {
    warm.add(each)
    warm.release(each)
  }

  warm.add(three)

  expect([one.closed, two.closed, three.closed]).toEqual([true, false, false])
  expect(warm.size).toBe(2)
})

it('says when every `claude` it closed in a session has ended', async () => {
  vi.useRealTimers()
  const warm = warmSessions(6)
  const ending = Promise.withResolvers<undefined>()
  const one = {...session('s1', 'm2'), close: async () => ending.promise}

  warm.add(one)
  warm.release(one)
  warm.claim(
    {sessionId: 's1', messageId: 'm1'},
    {
      model: 'haiku',
      compactionSettings: DEFAULTS,
      permissionMode: FULL_ACCESS,
      systemPrompt: '',
      mcpServers: [],
      skills: [],
      tools: DEFAULT_TREE_TOOLS,
    }
  )
  const closed = warm.closed('s1')

  await expect(
    Promise.race([
      closed.then(() => 'ended'),
      new Promise(resolve => {
        setTimeout(resolve, 0, 'closing')
      }),
    ])
  ).resolves.toBe('closing')

  ending.resolve(undefined)

  await expect(closed).resolves.toBeUndefined()
})

it('never closes a session writing a Reply to make room', () => {
  const warm = warmSessions(1)
  const one = session('s1', 'm')
  const two = session('s2', 'm')

  warm.add(one)
  warm.add(two)

  expect([one.closed, two.closed]).toEqual([false, false])

  warm.release(one)

  expect(one.closed).toBe(true)
  expect(warm.size).toBe(1)
})

it('closes each idle session holding a server signed in to, one writing a Reply only once the Reply ends, and none without the server', () => {
  const warm = warmSessions(6)
  const idle = {...session('s1', 'm'), mcpServers: [FAKE_SERVER]}
  const writing = {...session('s2', 'm'), mcpServers: [FAKE_SERVER]}
  const without = session('s3', 'm')

  for (const each of [idle, writing, without]) warm.add(each)
  warm.release(idle)
  warm.release(without)

  warm.closeHolding(FAKE_SERVER.id)

  expect([idle.closed, writing.closed, without.closed]).toEqual([
    true,
    false,
    false,
  ])

  warm.release(writing)

  expect(writing.closed).toBe(true)
  expect(warm.size).toBe(1)
})

it('closes every idle session as Claude is signed in to, says once they have ended, and closes one writing a Reply only once the Reply ends', async () => {
  vi.useRealTimers()
  const warm = warmSessions(6)
  const ending = Promise.withResolvers<undefined>()
  let closing = false

  const idle = {
    ...session('s1', 'm'),
    close: async () => {
      closing = true

      return ending.promise
    },
  }

  const writing = session('s2', 'm')

  warm.add(idle)
  warm.add(writing)
  warm.release(idle)

  const closed = warm.closeAll()

  expect([closing, writing.closed]).toEqual([true, false])
  await expect(
    Promise.race([
      closed.then(() => 'ended'),
      new Promise(resolve => {
        setTimeout(resolve, 0, 'closing')
      }),
    ])
  ).resolves.toBe('closing')

  ending.resolve(undefined)

  await expect(closed).resolves.toBeUndefined()

  warm.release(writing)

  expect(writing.closed).toBe(true)
  expect(warm.size).toBe(0)
})

it('closes each idle session it is told to forget, leaving one writing a Reply and another session open', () => {
  const warm = warmSessions(6)
  const idle = session('s1', 'm1')
  const writing = session('s1', 'm2')
  const other = session('s2', 'm')

  for (const each of [idle, writing, other]) warm.add(each)
  warm.release(idle)
  warm.release(other)

  warm.closeIdle(['s1'])

  expect([idle.closed, writing.closed, other.closed]).toEqual([
    true,
    false,
    false,
  ])

  warm.release(writing)

  expect(writing.closed).toBe(false)
  expect(warm.size).toBe(2)
})
