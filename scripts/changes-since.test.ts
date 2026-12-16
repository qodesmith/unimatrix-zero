import {execFile} from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {promisify} from 'node:util'
import {describe, expect, it, onTestFinished} from 'vitest'

import {
  changesSince,
  filesChangedSince,
  liveTestsReached,
  reRunCauses,
} from './changes-since.ts'

const ROOT = path.resolve(import.meta.dirname, '..')

const CLAUDE = 'app/provider-host/src/modules/claude-driver'
const CODEX = 'app/provider-host/src/modules/codex-driver'

describe('what a push since a result needs', () => {
  it('a new run for a live test, a recording, a Codex protocol type, a vendor pin file, the lockfile, a workspace package.json or a file a live test imports, and nothing for the rest', () => {
    const causes = reRunCauses(
      [
        `${CLAUDE}/streaming.live.test.ts`,
        `${CODEX}/recordings/started.ndjson`,
        `${CODEX}/protocol/v2/RateLimitReachedType.ts`,
        'app/main/src/modules/vendor-programs/dev-manifest.json',
        'app/provider-host/package.json',
        'bun.lock',
        'shared/contract/package.json',
        `${CLAUDE}/transcripts.ts`,
        `${CLAUDE}/streaming.test.ts`,
        'package.json',
        'docs/provider-dependencies.md',
        '.github/workflows/ci.yml',
      ],
      new Map([
        [
          `${CLAUDE}/streaming.live.test.ts`,
          [`${CLAUDE}/streaming.live.test.ts`],
        ],
        [
          'app/provider-host/package.json',
          [
            `${CLAUDE}/streaming.live.test.ts`,
            `${CODEX}/streaming.live.test.ts`,
          ],
        ],
        [
          `${CLAUDE}/transcripts.ts`,
          [
            `${CLAUDE}/instruction-files.live.test.ts`,
            `${CLAUDE}/streaming.live.test.ts`,
          ],
        ],
      ])
    )

    expect(causes).toEqual([
      {file: `${CLAUDE}/streaming.live.test.ts`, why: 'a live test'},
      {file: `${CODEX}/recordings/started.ndjson`, why: 'a recording'},
      {
        file: `${CODEX}/protocol/v2/RateLimitReachedType.ts`,
        why: 'checked by the Codex live test',
      },
      {
        file: 'app/main/src/modules/vendor-programs/dev-manifest.json',
        why: 'a vendor pin file',
      },
      {file: 'app/provider-host/package.json', why: 'a vendor pin file'},
      {file: 'bun.lock', why: 'the lockfile'},
      {file: 'shared/contract/package.json', why: 'a workspace package.json'},
      {
        file: `${CLAUDE}/transcripts.ts`,
        why: `imported by ${CLAUDE}/instruction-files.live.test.ts, ${CLAUDE}/streaming.live.test.ts`,
      },
    ])
  })
})

const execFileAsync = promisify(execFile)

async function repo() {
  // Vitest names a test by its real path, and macOS's temp folder is a link.
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'changes-since-'))
  )

  onTestFinished(async () => fs.rm(root, {recursive: true, force: true}))

  async function run(...args: string[]) {
    const {stdout} = await execFileAsync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args],
      {
        cwd: root,
        env: {
          ...process.env,
          // Git for Windows can't open `os.devNull` (`\\.\nul`), but maps this.
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
        },
      }
    )

    return stdout.trim()
  }

  async function commit(files: Record<string, string>, gone: string[] = []) {
    await Promise.all(
      Object.entries(files).map(async ([file, text]) =>
        fs.writeFile(path.join(root, file), text)
      )
    )
    await Promise.all(gone.map(async file => fs.rm(path.join(root, file))))
    await run('add', '--all')
    await run('commit', '--quiet', '--message', 'x')

    return run('rev-parse', 'HEAD')
  }

  await run('init', '--quiet')

  return {root, run, commit}
}

describe('the files changed since a result', () => {
  it('lists each file changed after the result’s commit, a moved file under both names, a Codex protocol type whose comment changed, and no other file whose comments alone changed', async () => {
    const {root, commit} = await repo()
    const generated = `${CODEX}/protocol/v2/Generated.ts`

    await fs.mkdir(path.join(root, path.dirname(generated)), {recursive: true})

    const from = await commit({
      'a.ts': '1',
      'old.ts': 'kept',
      'same.ts': '',
      'noted.ts': '// old\nf()',
      [generated]: '// old\nexport type A = 1',
    })

    await commit({
      'a.ts': '2',
      'noted.ts': 'f() // new',
      [generated]: '// new\nexport type A = 1',
    })
    const head = await commit({'new.ts': 'kept'}, ['old.ts'])

    expect(await filesChangedSince(root, from, head)).toEqual({
      ancestor: true,
      files: ['a.ts', generated, 'new.ts', 'old.ts'],
    })
  })

  it('finds no ancestor in a commit a force-push dropped, or one the checkout never fetched', async () => {
    const {root, run, commit} = await repo()
    const base = await commit({'a.ts': '1'})
    const dropped = await commit({'a.ts': '2'})
    await run('reset', '--quiet', '--hard', base)
    const head = await commit({'a.ts': '3'})

    expect(await filesChangedSince(root, dropped, head)).toEqual({
      ancestor: false,
    })
    expect(await filesChangedSince(root, 'f'.repeat(40), head)).toEqual({
      ancestor: false,
    })
  })
})

describe('the live tests a change reaches', () => {
  it('are each live test that imports the file at any depth, every live test for the Vitest config or its global setup, and none for a root package.json or the UI’s Vite config', () => {
    const reached = liveTestsReached(ROOT, [
      `${CLAUDE}/transcripts.ts`,
      'app/provider-host/src/modules/test-recordings/main.ts',
      `${CLAUDE}/streaming.test.ts`,
      'app/renderer/src/modules/canvas/re-read.ts',
      'docs/provider-dependencies.md',
      'package.json',
      'vitest.config.ts',
      'app/main/src/modules/git-program/test-setup.ts',
      'app/renderer/vite.config.ts',
    ])

    const both = [
      `${CLAUDE}/mcp-servers.live.test.ts`,
      `${CLAUDE}/streaming.live.test.ts`,
      `${CLAUDE}/usage.live.test.ts`,
      `${CODEX}/mcp-servers.live.test.ts`,
      `${CODEX}/streaming.live.test.ts`,
      `${CODEX}/usage.live.test.ts`,
    ]

    const every = [
      `${CLAUDE}/deletion.live.test.ts`,
      `${CLAUDE}/instruction-files.live.test.ts`,
      `${CLAUDE}/mcp-servers.live.test.ts`,
      `${CLAUDE}/sign-out.live.test.ts`,
      `${CLAUDE}/streaming.live.test.ts`,
      `${CLAUDE}/usage.live.test.ts`,
      `${CODEX}/deletion.live.test.ts`,
      `${CODEX}/instruction-files.live.test.ts`,
      `${CODEX}/mcp-servers.live.test.ts`,
      `${CODEX}/sign-out.live.test.ts`,
      `${CODEX}/streaming.live.test.ts`,
      `${CODEX}/usage.live.test.ts`,
    ]

    expect(reached).toEqual(
      new Map([
        [
          `${CLAUDE}/transcripts.ts`,
          [
            `${CLAUDE}/deletion.live.test.ts`,
            `${CLAUDE}/instruction-files.live.test.ts`,
            `${CLAUDE}/mcp-servers.live.test.ts`,
            `${CLAUDE}/sign-out.live.test.ts`,
            `${CLAUDE}/streaming.live.test.ts`,
            `${CLAUDE}/usage.live.test.ts`,
          ],
        ],
        ['app/provider-host/src/modules/test-recordings/main.ts', both],
        ['vitest.config.ts', every],
        ['app/main/src/modules/git-program/test-setup.ts', every],
      ])
    )
  })
})

describe('what changed since a result', () => {
  it('names each changed file a live test imports, and nothing for a file none imports or a doc', async () => {
    const {root, commit} = await repo()

    const from = await commit({
      'vitest.config.ts':
        "export default {test: {projects: [{test: {name: 'node'}}]}}",
      'a.live.test.ts': "import './b.ts'",
      'b.ts': '',
      'c.ts': '',
      'notes.md': '',
    })

    const head = await commit({'b.ts': '1', 'c.ts': '1', 'notes.md': '1'})

    expect(await changesSince(root, from, head)).toEqual({
      ancestor: true,
      causes: [{file: 'b.ts', why: 'imported by a.live.test.ts'}],
    })
  })
})
