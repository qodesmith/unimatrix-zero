import {describe, expect, it} from 'vitest'

import {pickLiveTests, recordingsOf} from './live-test-selection.ts'

const CLAUDE = 'app/host/src/modules/claude-driver/streaming.live.test.ts'
const CODEX = 'app/host/src/modules/codex-driver/streaming.live.test.ts'

function source(tests: string[], helper = "'TEAL'") {
  return `import {describe, expect, it} from 'vitest'

function word() {
  return ${helper}
}

describe('a live Provider', () => {
${tests.join('\n\n')}
})
`
}

function twoDescribes(first: string[], second: string[]) {
  return `${source(first)}
describe('a live Provider nobody signed in to', () => {
${second.join('\n\n')}
})
`
}

const WARM = `  it('[records] [dep:warm] continues warm', async () => {
    expect(await reply(['warm.ndjson', 'resumed.ndjson'])).toBe(word())
  }, 180_000)`

const STOPPED = `  it('[dep:stopped] stops a Reply', async () => {
    expect(await reply([])).toBe('stopped')
  })`

const MAC_ONLY = `  it.runIf(process.platform === 'darwin')(
    '[records] reaches the developer folder',
    async () => {
      expect(await reply(['developer.ndjson'])).toBe('yes')
    }
  )`

const UNTAGGED = `  it('forgets a failed Prompt', async () => {
    expect(await reply([])).toBe('forgotten')
  })`

const BASE = source([WARM, STOPPED, MAC_ONLY, UNTAGGED])

function titlesOf(after: string, before: string | null = BASE) {
  return pickLiveTests({
    liveTests: [{file: CLAUDE, before, after}],
    changed: [],
  }).picked.map(test => test.title)
}

describe('the live tests a PR that moves no pin runs', () => {
  it('are none when the file holds the same code, whatever its comments, layout and types', () => {
    expect(
      titlesOf(
        BASE.replace(
          'async () => {',
          'async (): Promise<void> => {\n    // why'
        )
      )
    ).toEqual([])
  })

  it('are the tagged test the PR adds and no other', () => {
    const added = `  it('[dep:added] reaches a command', async () => {
    expect(await reply([])).toBe('reached')
  })`

    expect(
      titlesOf(source([WARM, added, STOPPED, MAC_ONLY, UNTAGGED]))
    ).toEqual(['[dep:added] reaches a command'])
  })

  it('are the test whose title, body, time limit or run condition changed', () => {
    expect(titlesOf(BASE.replace('stops a Reply', 'ends a Reply'))).toEqual([
      '[dep:stopped] ends a Reply',
    ])
    expect(titlesOf(BASE.replace("'stopped'", "'aborted'"))).toEqual([
      '[dep:stopped] stops a Reply',
    ])
    expect(titlesOf(BASE.replace('180_000', '240_000'))).toEqual([
      '[records] [dep:warm] continues warm',
    ])
    expect(titlesOf(BASE.replace("'darwin'", "'linux'"))).toEqual([
      '[records] reaches the developer folder',
    ])
  })

  it('are a test moved into another `describe`, and no other', () => {
    expect(
      titlesOf(
        twoDescribes([WARM, MAC_ONLY, UNTAGGED], [STOPPED]),
        twoDescribes([WARM, STOPPED, MAC_ONLY, UNTAGGED], [])
      )
    ).toEqual(['[dep:stopped] stops a Reply'])
  })

  it('leave out a changed test that carries no tag', () => {
    expect(titlesOf(BASE.replace("'forgotten'", "'gone'"))).toEqual([])
  })

  it('are every tagged test in a file that changed outside any test, or that is new', () => {
    const all = [
      '[records] [dep:warm] continues warm',
      '[dep:stopped] stops a Reply',
      '[records] reaches the developer folder',
    ]

    expect(
      titlesOf(source([WARM, STOPPED, MAC_ONLY, UNTAGGED], "'OTTER'"))
    ).toEqual(all)
    expect(titlesOf(BASE, null)).toEqual(all)
  })

  it('refuses a live test file where a test’s or a `describe`’s title isn’t a plain string, but reads such a file at the base', () => {
    const computed =
      "  it('[dep:computed] ' + word(), () => {\n    expect(1).toBe(1)\n  })"

    const refused = `${CLAUDE} has a test or a \`describe\` whose title isn't a plain string`

    expect(() => titlesOf(source([STOPPED, computed]))).toThrow(refused)
    expect(() =>
      titlesOf(
        source([STOPPED]).replace(
          "describe('a live Provider'",
          'describe(word()'
        )
      )
    ).toThrow(refused)
    expect(titlesOf(source([STOPPED]), source([STOPPED, computed]))).toEqual([
      '[dep:stopped] stops a Reply',
    ])
  })

  it('refuses a live test file that doesn’t parse', () => {
    expect(() => titlesOf('describe(')).toThrow(CLAUDE)
  })

  it('counts every tagged test at the head, in changed files and unchanged ones', () => {
    expect(
      pickLiveTests({
        liveTests: [
          {file: CLAUDE, before: BASE, after: BASE},
          {file: CODEX, before: null, after: source([STOPPED, UNTAGGED])},
        ],
        changed: [],
      })
    ).toMatchObject({
      picked: [{file: CODEX, title: '[dep:stopped] stops a Reply'}],
      total: 4,
    })
  })
})

describe('a changed recorder or recording', () => {
  const liveTests = [
    {file: CLAUDE, before: BASE, after: BASE},
    {file: CODEX, before: BASE, after: BASE},
  ]

  function ran(changed: string[], files = liveTests) {
    return pickLiveTests({liveTests: files, changed}).picked.map(
      ({file, title}) => ({file, title})
    )
  }

  it('runs the tests that record in the recorder’s module', () => {
    expect(ran(['app/host/src/modules/codex-driver/recording.ts'])).toEqual([
      {file: CODEX, title: '[records] [dep:warm] continues warm'},
      {file: CODEX, title: '[records] reaches the developer folder'},
    ])
  })

  it('runs the test in its module that names the recording', () => {
    expect(
      ran(['app/host/src/modules/claude-driver/recordings/resumed.ndjson'])
    ).toEqual([{file: CLAUDE, title: '[records] [dep:warm] continues warm'}])
  })

  it('runs every test that records in a file that names the recording outside any test', () => {
    const shared = source([WARM, STOPPED, MAC_ONLY], "'shared.ndjson'")

    expect(
      ran(
        ['app/host/src/modules/claude-driver/recordings/shared.ndjson'],
        [{file: CLAUDE, before: shared, after: shared}]
      )
    ).toEqual([
      {file: CLAUDE, title: '[records] [dep:warm] continues warm'},
      {file: CLAUDE, title: '[records] reaches the developer folder'},
    ])
  })
})

describe('the recordings the tests that ran must have rewritten', () => {
  it('are the ones in a test’s module that the test names', () => {
    const {picked} = pickLiveTests({
      liveTests: [{file: CLAUDE, before: null, after: BASE}],
      changed: [],
    })

    expect(
      recordingsOf({
        tests: picked.filter(test => test.title.includes('warm')),
        recordings: [
          'app/host/src/modules/claude-driver/recordings/warm.ndjson',
          'app/host/src/modules/claude-driver/recordings/resumed.ndjson',
          'app/host/src/modules/claude-driver/recordings/developer.ndjson',
          'app/host/src/modules/codex-driver/recordings/warm.ndjson',
        ],
        changed: [],
      })
    ).toEqual([
      'app/host/src/modules/claude-driver/recordings/warm.ndjson',
      'app/host/src/modules/claude-driver/recordings/resumed.ndjson',
    ])
  })

  it('include one that the test’s file names outside any test, when the test records', () => {
    const {picked} = pickLiveTests({
      liveTests: [
        {
          file: CLAUDE,
          before: null,
          after: source([WARM, STOPPED], "'shared.ndjson'"),
        },
      ],
      changed: [],
    })

    const shared = 'app/host/src/modules/claude-driver/recordings/shared.ndjson'

    expect(
      picked.map(test => ({
        title: test.title,
        rewrites: recordingsOf({
          tests: [test],
          recordings: [shared],
          changed: [],
        }),
      }))
    ).toEqual([
      {title: '[records] [dep:warm] continues warm', rewrites: [shared]},
      {title: '[dep:stopped] stops a Reply', rewrites: []},
    ])
  })

  it('include every one the PR changed, though no test names it, and none the PR deleted', () => {
    const unnamed =
      'app/host/src/modules/claude-driver/recordings/unnamed.ndjson'

    const deleted =
      'app/host/src/modules/claude-driver/recordings/deleted.ndjson'

    expect(
      recordingsOf({
        tests: [],
        recordings: [
          unnamed,
          'app/host/src/modules/claude-driver/recordings/warm.ndjson',
        ],
        changed: [unnamed, deleted],
      })
    ).toEqual([unnamed])
  })
})
