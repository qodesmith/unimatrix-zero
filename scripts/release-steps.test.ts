import type {NotesRequest} from './release-notes-draft.ts'
import type {ReleaseRequest} from './release-steps.ts'
import type {Server} from 'node:http'

import {signManifest} from '@uz/app-bundle/signature'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {createHash, generateKeyPairSync} from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {describe, expect, test} from 'vitest'
import {z} from 'zod'

import {manifestFor, TEST_PRIVATE_KEY} from '../shell/scripts/bundle'
import {readManifest} from './release-manifest.ts'

const SCRIPTS = import.meta.dirname

process.noAsar = true

const ReleaseState = z.object({
  isDraft: z.boolean(),
  latest: z.boolean().optional(),
})

function keyPair() {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519')

  return {
    trusted: publicKey.export({type: 'spki', format: 'der'}).toString('base64'),
    secret: privateKey.export({type: 'pkcs8', format: 'pem'}).toString(),
  }
}

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

async function listen(server: Server) {
  return new Promise<string>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const address = z.object({port: z.number()}).parse(server.address())
      resolve(`http://127.0.0.1:${address.port}/manifest.json`)
    })
  })
}

interface Site {
  status: number
  body: string | null
}

async function world() {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-release-'))
  )

  const repo = path.join(home, 'repo')
  const origin = path.join(home, 'origin.git')
  const bin = path.join(home, 'bin')
  const keys = keyPair()
  const site: Site = {status: 200, body: null}

  function write(file: string, text: string, mode?: number) {
    fs.mkdirSync(path.dirname(path.join(home, file)), {recursive: true})
    fs.writeFileSync(path.join(home, file), text, {mode})
  }

  write('gitconfig', '[user]\nname = Sam\nemail = sam@example.com\n')
  write('calls.log', '')
  write('issues.json', '[]')
  write('prs.json', '{}')
  write('claude-answers', 'You can rename a Tree.\n')
  write('key.pem', keys.secret)
  write(
    'bin/gh',
    `#!/bin/sh\nexec bun "${path.join(SCRIPTS, 'release-fake-gh.ts')}" "$@"\n`,
    0o755
  )
  write(
    'bin/bw',
    `#!/bin/sh
echo "bw $*" >> "$FAKE_HOME/calls.log"
case "$1" in
  status) echo '{"status":"unlocked"}' ;;
  get) cat "$FAKE_HOME/key.pem" ;;
esac
`,
    0o755
  )
  write(
    'bin/claude',
    `#!/bin/sh
echo "claude" >> "$FAKE_HOME/calls.log"
printf '%s\\n' "$@" > "$FAKE_HOME/claude-args"
pwd > "$FAKE_HOME/claude-folder"
ls -A > "$FAKE_HOME/claude-sees"
cat > "$FAKE_HOME/claude-asked"
cat "$FAKE_HOME/claude-answers"
[ ! -e "$FAKE_HOME/claude-fails" ]
`,
    0o755
  )

  const env = {
    ...process.env,
    FAKE_HOME: home,
    GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TRACE: path.join(home, 'git.log'),
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  }

  function git(...args: string[]) {
    return execFileSync('git', args, {
      cwd: repo,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  }

  function commit(file: string, text: string) {
    write(path.join('repo', file), text)
    git('add', '-A')
    git('commit', '-qm', `Change ${file}`)

    return git('rev-parse', 'HEAD')
  }

  execFileSync('git', ['init', '-q', '--bare', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('remote', 'add', 'origin', origin)
  write(
    'origin.git/hooks/post-receive',
    '#!/bin/sh\nwhile read -r _ _ ref; do echo "push $ref" >> "$FAKE_HOME/calls.log"; done\n',
    0o755
  )
  write('repo/package.json', '{"name": "app", "workspaces": ["local"]}\n')
  write('repo/local/package.json', '{"name": "local", "version": "1.0.0"}\n')
  write('repo/.gitignore', 'node_modules\n')
  execFileSync('bun', ['install'], {cwd: repo, env, stdio: 'ignore'})
  commit('README.md', 'The app.\n')
  git('push', '-q', 'origin', 'main')

  function onSite() {
    try {
      return git('--git-dir', origin, 'show', 'gh-pages:manifest.json')
    } catch {
      return null
    }
  }

  const server = http.createServer((_request, response) => {
    const body = site.body ?? onSite()
    response.statusCode = body === null ? 404 : site.status
    response.end(body ?? '')
  })

  const manifestUrl = await listen(server)

  async function run(
    request: ReleaseRequest | NotesRequest,
    {typed = 'yes', generation = 1, minShell = 1, searched = env.PATH} = {}
  ) {
    const child = spawn(
      'bun',
      [
        path.join(SCRIPTS, 'release-harness.ts'),
        JSON.stringify({
          home,
          manifestUrl,
          publicKey: keys.trusted,
          generation,
          minShell,
          request,
        }),
      ],
      {env: {...env, PATH: searched}, stdio: ['pipe', 'pipe', 'pipe']}
    )

    let output = ''

    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text: string) => {
        output += text
      })
    }

    child.stdin.on('error', () => {})
    child.stdin.end(`${typed}\n`)

    const code = await new Promise<number | null>(resolve => {
      child.on('close', resolve)
    })

    return {ok: code === 0, output}
  }

  return {
    home,
    keys,
    site,
    write,
    git,
    commit,
    release: async (request: ReleaseRequest, options = {}) =>
      run(request, options),

    publishSite(files: Record<string, string>) {
      fs.rmSync(path.join(home, 'site'), {recursive: true, force: true})

      for (const [file, text] of Object.entries(files)) {
        write(path.join('site', file), text)
      }

      const {status, stderr} = spawnSync(
        'bun',
        [
          '-e',
          `import {releaseGit} from ${JSON.stringify(path.join(SCRIPTS, 'release-git.ts'))}
           await releaseGit(process.cwd()).pushSite(${JSON.stringify(path.join(home, 'site'))}, 'abc')`,
        ],
        {cwd: repo, env, encoding: 'utf8'}
      )

      return {ok: status === 0, output: stderr}
    },

    pages: () =>
      git('--git-dir', origin, 'ls-tree', '-r', '--name-only', 'gh-pages')
        .split('\n')
        .toSorted(),

    pagesManifest: onSite,

    first: async () =>
      run(
        {kind: 'bundle', version: '1.0.0', firstRelease: true},
        {typed: git('rev-parse', 'HEAD')}
      ),

    next: async (version: string, options = {}) =>
      run({kind: 'bundle', version, firstRelease: false}, options),

    draft: async (version: string, {force = false, ...options} = {}) =>
      run({kind: 'notes', version, force}, options),

    /** A PATH with this machine's own `claude` left out of it. */
    withoutClaude() {
      const tools = path.join(home, 'tools')
      fs.rmSync(path.join(bin, 'claude'))
      fs.mkdirSync(tools)

      for (const tool of ['bun', 'git']) {
        const found = execFileSync('sh', ['-c', `command -v ${tool}`], {
          encoding: 'utf8',
        }).trim()

        fs.symlinkSync(found, path.join(tools, tool))
      }

      return [bin, tools].join(path.delimiter)
    },

    manifest: () => {
      const text = onSite()

      return text === null ? null : readManifest(text, keys.trusted)
    },

    published(tag: string) {
      const file = path.join(home, 'releases', tag, 'state.json')

      return fs.existsSync(file)
        ? ReleaseState.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
        : null
    },

    has: (file: string) => fs.existsSync(path.join(home, file)),

    read: (file: string) => fs.readFileSync(path.join(home, file), 'utf8'),

    remoteTag: (tag: string) =>
      git('ls-remote', 'origin', `refs/tags/${tag}`).split('\t')[0],

    calls: () => fs.readFileSync(path.join(home, 'calls.log'), 'utf8'),

    async close() {
      await new Promise(resolve => {
        server.close(resolve)
      })
      fs.rmSync(home, {recursive: true, force: true})
    },
  }
}

type World = Awaited<ReturnType<typeof world>>

const it = test.extend<{at: World}>({
  at: async ({}, use) => {
    const at = await world()
    await use(at)
    await at.close()
  },
})

function nothingLeft(at: World, tag: string) {
  return {
    release: at.published(tag),
    localTag: at.git('tag', '--list', tag),
    remoteTag: at.remoteTag(tag),
    kept: at.has(path.join('kept', tag)),
    keyRead: at.calls().includes('bw get'),
  }
}

const NOTHING = {
  release: null,
  localTag: '',
  remoteTag: '',
  kept: false,
  keyRead: false,
}

async function firstRefusing(at: World, ref: string) {
  at.write(
    'origin.git/hooks/pre-receive',
    `#!/bin/sh\nwhile read -r _ _ ref; do [ "$ref" != ${ref} ] || exit 1; done\n`,
    0o755
  )
  const stopped = await at.first()
  fs.rmSync(path.join(at.home, 'origin.git/hooks/pre-receive'))

  return stopped
}

async function stopBeforeTheManifest(at: World) {
  return firstRefusing(at, 'refs/heads/gh-pages')
}

async function failTheTagPush(at: World) {
  return firstRefusing(at, 'refs/tags/v1.0.0')
}

async function plantUnpushedDraft(at: World) {
  at.write('killed', '')
  await at.first()
  fs.rmSync(path.join(at.home, 'killed'))
  fs.cpSync(
    path.join(at.home, 'kept/v1.0.0/assets'),
    path.join(at.home, 'releases/v1.0.0/assets'),
    {recursive: true}
  )
  at.write('releases/v1.0.0/state.json', '{"isDraft": true}')
  at.git('push', '-q', 'origin', 'refs/tags/v1.0.0')
}

function closedIssue(
  number: number,
  title: string,
  {
    commit,
    pr,
    duplicateOf,
  }: {commit?: string; pr?: string; duplicateOf?: number} = {}
) {
  const closer = commit ? {oid: commit} : pr ? {mergeCommit: {oid: pr}} : null

  return {
    number,
    title,
    stateReason: duplicateOf ? 'DUPLICATE' : 'COMPLETED',
    duplicateOf: duplicateOf ? {number: duplicateOf} : null,
    timelineItems: {nodes: [{closer}]},
  }
}

describe.skipIf(process.platform === 'win32').concurrent('a release', () => {
  it('ships the first bundle: tag, release, then a manifest signed for the bytes that were tested', async ({
    at,
  }) => {
    const commit = at.git('rev-parse', 'HEAD')
    const {ok, output} = await at.first()

    expect(output).toContain('v1.0.0 is out.')
    expect(ok).toBe(true)
    expect(at.remoteTag('v1.0.0')).toBe(commit)
    expect(at.published('v1.0.0')).toEqual({isDraft: false, latest: true})
    expect(at.manifest()).toMatchObject({
      sequence: 1,
      bundles: [{version: '1.0.0', commit, sha256: sha256('app 1.0.0\n')}],
      shell: {generation: 1, files: {}},
      fixed: [],
    })
    expect(at.has('kept/v1.0.0/source-maps/main.mjs.map')).toBe(true)
    expect(fs.readFileSync(path.join(at.home, 'live-tested'), 'utf8')).toBe(
      'app 1.0.0\n'
    )

    const calls = at.calls()

    const order = [
      'release create',
      'run watch',
      'bw get',
      'push refs/tags/v1.0.0',
      'release edit',
      'push refs/heads/gh-pages',
    ]

    const places = order.map(call => calls.indexOf(call))
    expect(places).toEqual(places.toSorted((a, b) => a - b))
    expect(places).not.toContain(-1)
  })

  it('stops the first release when the commit id typed is wrong', async ({
    at,
  }) => {
    const {ok} = await at.release(
      {kind: 'bundle', version: '1.0.0', firstRelease: true},
      {typed: 'yes'}
    )

    expect(ok).toBe(false)
    expect(nothingLeft(at, 'v1.0.0')).toEqual(NOTHING)
  })

  it('shows the diff since the last bundle, and lists what the release fixed', async ({
    at,
  }) => {
    const before = at.git('rev-parse', 'HEAD')
    await at.first()
    at.commit('release-notes/v1.1.0.md', 'Fewer crashes.\n')
    const byCommit = at.commit('fix.txt', 'the reviewed line\n')
    const byPr = at.commit('more.txt', 'more\n')
    at.git('push', '-q', 'origin', 'main')
    at.write(
      'issues.json',
      JSON.stringify([
        {
          data: {
            repository: {
              issues: {
                nodes: [
                  closedIssue(1, 'a crash [fp-0000aaaa]', {commit: byCommit}),
                  closedIssue(2, 'again [fp-0000bbbb]', {duplicateOf: 1}),
                  closedIssue(3, 'a PR closed it', {pr: byPr}),
                  closedIssue(4, 'closed by hand [fp-0000cccc]'),
                  closedIssue(5, 'an older release', {commit: before}),
                ],
              },
            },
          },
        },
      ])
    )

    const {output} = await at.next('1.1.0')

    expect(output).toContain('+the reviewed line')
    expect(at.manifest()).toMatchObject({
      sequence: 2,
      bundles: [{version: '1.1.0', commit: byPr}],
      fixed: [
        {
          issue: 1,
          version: '1.1.0',
          fingerprints: ['fp-0000aaaa', 'fp-0000bbbb'],
          duplicates: [2],
        },
        {issue: 3, version: '1.1.0', fingerprints: [], duplicates: []},
      ],
    })
  })

  it('shows the lines of a file that a pushed attribute marks as binary', async ({
    at,
  }) => {
    await at.first()
    at.commit('release-notes/v1.1.0.md', 'Fewer crashes.\n')
    at.commit('hidden.ts', 'the hidden line\n')
    at.commit('.gitattributes', 'hidden.ts -diff\n.gitattributes -diff\n')
    at.git('push', '-q', 'origin', 'main')
    const {output} = await at.next('1.1.0', {typed: 'no'})

    expect(output).toContain('+the hidden line')
    expect(output).toContain('+hidden.ts -diff')
  })

  it('ships a shell that carries the published bundle, and never as GitHub’s Latest', async ({
    at,
  }) => {
    await at.first()
    const {ok} = await at.release({kind: 'shell'})

    expect(ok).toBe(true)
    expect(at.published('shell-1')).toEqual({isDraft: false, latest: false})
    expect(at.manifest()).toMatchObject({
      sequence: 2,
      bundles: [{version: '1.0.0'}],
      shell: {
        generation: 1,
        tag: 'shell-1',
        files: {
          'a.dmg': sha256('a.dmg\n'),
          'b.dmg': sha256('b.dmg\n'),
          'c.dmg': sha256('c.dmg\n'),
          'd.exe': sha256('d.exe\n'),
          'e.AppImage': sha256('e.AppImage\n'),
        },
      },
    })
    expect(
      fs.readFileSync(path.join(at.home, 'built-in/app.uzbundle'), 'utf8')
    ).toBe('app 1.0.0\n')
    expect(
      readManifest(
        fs.readFileSync(path.join(at.home, 'built-in/manifest.json'), 'utf8'),
        at.keys.trusted
      )?.sequence
    ).toBe(1)
  })

  it('stops a shell when the published bundle isn’t the one the manifest lists', async ({
    at,
  }) => {
    await at.first()
    at.write('releases/v1.0.0/assets/unimatrix-zero.asar', 'someone else’s')
    const {output} = await at.release({kind: 'shell'})

    expect(output).toContain('isn’t the bundle the manifest lists')
    expect(at.published('shell-1')).toBeNull()
  })

  it('holds back a bundle that needs a shell nobody has yet', async ({at}) => {
    await at.first()
    const {output} = await at.next('1.1.0', {generation: 2, minShell: 2})

    expect(output).toContain('Release the shell first: bun run release shell')
    expect(at.published('v1.1.0')).toBeNull()
  })

  it('tags the commit itself when git is set to sign every tag', async ({
    at,
  }) => {
    const commit = at.git('rev-parse', 'HEAD')
    at.git('config', 'tag.gpgSign', 'true')
    at.git('config', 'core.editor', 'true')
    const {output} = await at.first()

    expect(output).toContain('v1.0.0 is out.')
    expect(at.remoteTag('v1.0.0')).toBe(commit)
  })
})

describe.skipIf(process.platform === 'win32').concurrent('preflight', () => {
  it('stops on a manifest signed by anyone else, even with --first-release', async ({
    at,
  }) => {
    at.site.body = signManifest(
      z.record(z.string(), z.json()).parse(
        manifestFor({
          info: {version: '0.9.0', commit: 'a'.repeat(40), minShell: 1},
          file: TEST_PRIVATE_KEY,
          signature: `${'A'.repeat(86)}==`,
          sequence: 1,
          expires: new Date(0),
          generation: 1,
        })
      ),
      keyPair().secret
    )
    const {output} = await at.first()

    expect(output).toContain('isn’t signed with the release key')
    expect(nothingLeft(at, 'v1.0.0')).toEqual(NOTHING)
  })

  it('stops when the site fails, rather than taking it for a first release', async ({
    at,
  }) => {
    at.site.body = 'down'
    at.site.status = 503
    const {output} = await at.first()

    expect(output).toContain('answered 503')
    expect(nothingLeft(at, 'v1.0.0')).toEqual(NOTHING)
  })

  it('asks for --first-release when there is no manifest, and refuses it when there is one', async ({
    at,
  }) => {
    const missing = await at.next('1.0.0')
    await at.first()

    const extra = await at.release(
      {kind: 'bundle', version: '1.1.0', firstRelease: true},
      {typed: at.git('rev-parse', 'HEAD')}
    )

    expect(missing.output).toContain('add --first-release')
    expect(extra.output).toContain('Leave out --first-release')
    expect(at.manifest()?.sequence).toBe(1)
  })

  it('stops until the site serves the last release’s manifest', async ({
    at,
  }) => {
    await at.first()
    at.git('fetch', '-q', 'origin', 'gh-pages')
    at.site.body = at.git('show', 'FETCH_HEAD:manifest.json')
    await at.release({kind: 'shell'})
    const {output} = await at.next('1.1.0')

    expect(output).toContain('wait a few minutes and try again')
    expect(at.manifest()?.sequence).toBe(2)
  })

  it('stops when someone puts an older manifest back, or takes it away', async ({
    at,
  }) => {
    await at.first()
    at.git('fetch', '-q', 'origin', 'gh-pages')
    const older = at.git('rev-parse', 'FETCH_HEAD')
    await at.release({kind: 'shell'})
    at.git('push', '-qf', 'origin', `${older}:refs/heads/gh-pages`)
    const putBack = await at.next('1.1.0')
    at.git('push', '-q', 'origin', ':refs/heads/gh-pages')

    const takenAway = await at.release(
      {kind: 'bundle', version: '1.1.0', firstRelease: true},
      {typed: at.git('rev-parse', 'HEAD')}
    )

    expect(putBack.output).toContain('serves an older manifest')
    expect(takenAway.output).toContain('serves no manifest')
    expect(at.published('v1.1.0')).toBeNull()
  })

  it('stops on uncommitted changes, and on a commit that isn’t merged', async ({
    at,
  }) => {
    at.write('repo/stray.txt', 'stray')
    const dirty = await at.first()
    at.commit('stray.txt', 'stray')
    const unmerged = await at.first()

    expect(dirty.output).toContain('isn’t a clean copy')
    expect(unmerged.output).toContain('isn’t on origin/main')
    expect(nothingLeft(at, 'v1.0.0')).toEqual(NOTHING)
  })

  it('stops when the changes aren’t confirmed, and on a version already used', async ({
    at,
  }) => {
    await at.first()
    at.commit('release-notes/v1.1.0.md', 'Fewer crashes.\n')
    at.git('push', '-q', 'origin', 'main')
    const refused = await at.next('1.1.0', {typed: 'no'})
    const reused = await at.next('1.0.0')

    expect(refused.ok).toBe(false)
    expect(at.published('v1.1.0')).toBeNull()
    expect(reused.output).toContain('v1.0.0 already exists')
  })
})

describe
  .skipIf(process.platform === 'win32')
  .concurrent('a release that stops', () => {
    it.for(['live-fails', 'smoke-fails'])(
      'leaves nothing behind and never reads the key: %s',
      async (flag, {at}) => {
        at.write(flag, '')
        const {ok} = await at.first()

        expect(ok).toBe(false)
        expect(at.has('live-tested')).toBe(true)
        expect(nothingLeft(at, 'v1.0.0')).toEqual(NOTHING)
      }
    )

    it('pushes nothing when Bitwarden holds another key', async ({at}) => {
      at.write('key.pem', keyPair().secret)
      const {output} = await at.first()

      expect(output).toContain('isn’t the one the shells trust')
      expect(nothingLeft(at, 'v1.0.0')).toEqual({...NOTHING, keyRead: true})
    })

    it('signs nothing when the checkout changes while the smoke runs', async ({
      at,
    }) => {
      at.write(
        'bin/gh',
        `#!/bin/sh\n[ "$1 $2" != "run watch" ] || echo later > "$FAKE_HOME/repo/later.txt"\nexec bun "${path.join(SCRIPTS, 'release-fake-gh.ts')}" "$@"\n`,
        0o755
      )
      const {output} = await at.first()

      expect(output).toContain('isn’t a clean copy')
      expect(nothingLeft(at, 'v1.0.0')).toEqual(NOTHING)
    })

    it('keeps its record while the draft can’t be deleted, so a later run clears it', async ({
      at,
    }) => {
      at.write('smoke-fails', '')
      at.write('delete-fails', '')
      await at.first()
      const blocked = await at.first()
      fs.rmSync(path.join(at.home, 'smoke-fails'))
      fs.rmSync(path.join(at.home, 'delete-fails'))
      const cleared = await at.first()

      expect(blocked.output).toContain('Couldn’t delete the draft of v1.0.0')
      expect(cleared.output).toContain('v1.0.0 is out.')
    })

    it('is cleared by the next run after a hard kill', async ({at}) => {
      at.write('killed', '')
      await at.first()
      expect(at.git('tag', '--list')).toBe('v1.0.0')

      fs.rmSync(path.join(at.home, 'killed'))
      const {ok} = await at.first()

      expect(ok).toBe(true)
      expect(at.manifest()?.sequence).toBe(1)
    })

    it('says what to do next when the tag push fails', async ({at}) => {
      const {output} = await failTheTagPush(at)

      expect(output).toContain(
        'v1.0.0 may be on GitHub. Run the release again: it either clears v1.0.0 or says how to finish it.'
      )

      const theirs = at.git('commit-tree', 'HEAD^{tree}', '-m', 'Theirs')
      at.git('push', '-q', 'origin', `${theirs}:refs/tags/v1.0.0`)
      const again = await at.first()

      expect(again.output).toContain(
        `v1.0.0 on GitHub points at ${theirs}, not the ${at.git('rev-parse', 'HEAD')} built here, so someone else pushed it. Remove the tag there, then run again.`
      )
      expect(again.output).not.toContain('--resume')
    })

    it('keeps a public release, holds the next one back, and finishes with --resume', async ({
      at,
    }) => {
      const stopped = await stopBeforeTheManifest(at)

      const another = await at.release(
        {kind: 'bundle', version: '1.1.0', firstRelease: true},
        {typed: at.git('rev-parse', 'HEAD')}
      )

      const resumed = await at.release({kind: 'resume', tag: 'v1.0.0'})

      expect(stopped.ok).toBe(false)
      expect(stopped.output).toContain(
        'Finish it: bun run release --resume v1.0.0'
      )
      expect(another.output).toContain('bun run release --resume v1.0.0')
      expect(resumed.output).toContain('v1.0.0 is out.')
      expect(at.published('v1.0.0')?.isDraft).toBe(false)
      expect(at.manifest()).toMatchObject({
        sequence: 1,
        bundles: [{version: '1.0.0', sha256: sha256('app 1.0.0\n')}],
      })
    })

    it.for([false, true])(
      'keeps a release whose tag was deleted after it went public, and finishes it once the tag is back (draft: %s)',
      async (isDraft, {at}) => {
        await stopBeforeTheManifest(at)
        at.git('push', '-q', 'origin', ':refs/tags/v1.0.0')
        at.write('releases/v1.0.0/state.json', JSON.stringify({isDraft}))
        const {output} = await at.first()

        expect(output).toContain(
          'v1.0.0 was pushed, but its tag is gone from GitHub and its manifest isn’t published. Push the tag back with git push origin refs/tags/v1.0.0, then finish it: bun run release --resume v1.0.0'
        )
        expect(at.published('v1.0.0')).toEqual({isDraft})

        at.git('push', '-q', 'origin', 'refs/tags/v1.0.0')
        const resumed = await at.release({kind: 'resume', tag: 'v1.0.0'})

        expect(resumed.output).toContain('v1.0.0 is out.')
        expect(at.published('v1.0.0')?.isDraft).toBe(false)
      }
    )

    it('never builds a version again once its tag was on GitHub, and lets a newer one ship', async ({
      at,
    }) => {
      await stopBeforeTheManifest(at)
      at.git('push', '-q', 'origin', ':refs/tags/v1.0.0')
      at.git('tag', '--delete', 'v1.0.0')
      fs.rmSync(path.join(at.home, 'releases/v1.0.0'), {recursive: true})
      const again = await at.first()

      const newer = await at.release(
        {kind: 'bundle', version: '1.0.1', firstRelease: true},
        {typed: at.git('rev-parse', 'HEAD')}
      )

      expect(again.output).toContain(
        'v1.0.0 was on GitHub and is gone, and a version is never reused. Release a newer version instead.'
      )
      expect(at.published('v1.0.0')).toBeNull()
      expect(newer.output).toContain('v1.0.1 is out.')
    })

    it('remembers on --resume that the tag was on GitHub', async ({at}) => {
      await stopBeforeTheManifest(at)
      const record = path.join(at.home, 'kept/v1.0.0/release.json')
      fs.writeFileSync(
        record,
        fs.readFileSync(record, 'utf8').replace('"confirmed"', '"pushing"')
      )
      at.write('view-fails', '')
      await at.release({kind: 'resume', tag: 'v1.0.0'})
      fs.rmSync(path.join(at.home, 'view-fails'))
      at.git('push', '-q', 'origin', ':refs/tags/v1.0.0')
      fs.rmSync(path.join(at.home, 'releases/v1.0.0'), {recursive: true})
      const {output} = await at.first()

      expect(output).toContain('a version is never reused')
    })

    it.for(['draft', 'nothing'])(
      'clears a release whose tag never reached GitHub, which has: %s',
      async (left, {at}) => {
        await failTheTagPush(at)

        if (left === 'nothing') {
          fs.rmSync(path.join(at.home, 'releases/v1.0.0'), {recursive: true})
        }

        const {output} = await at.first()

        expect(output).toContain('Clearing v1.0.0')
        expect(output).toContain('v1.0.0 is out.')
      }
    )

    it('clears nothing while GitHub won’t say whether a pushed release is a draft', async ({
      at,
    }) => {
      await stopBeforeTheManifest(at)
      at.git('push', '-q', 'origin', ':refs/tags/v1.0.0')
      at.write('view-fails', '')
      const {output} = await at.first()

      expect(output).toContain('gh release view v1.0.0 --json isDraft failed.')
      expect(at.published('v1.0.0')?.isDraft).toBe(false)
    })

    it('signs nothing on --resume for a tag this machine never pushed', async ({
      at,
    }) => {
      await plantUnpushedDraft(at)
      const {output} = await at.release({kind: 'resume', tag: 'v1.0.0'})

      expect(output).toContain(
        'This machine never pushed v1.0.0, so it may not have passed the smoke test. Nothing was signed.'
      )
      expect(at.calls()).not.toContain('bw get')
      expect(at.published('v1.0.0')).toEqual({isDraft: true})
      expect(at.manifest()).toBeNull()
    })

    it('neither offers --resume nor clears a tag on GitHub that this machine never pushed', async ({
      at,
    }) => {
      await plantUnpushedDraft(at)
      const {output} = await at.first()

      expect(output).toContain(
        'v1.0.0 is on GitHub, but this machine never pushed it. Remove the tag there, then run again.'
      )
      expect(output).not.toContain('--resume')
      expect(at.published('v1.0.0')).toEqual({isDraft: true})
      expect(at.remoteTag('v1.0.0')).not.toBe('')
    })

    it('stops --resume when GitHub won’t say whether the release is a draft', async ({
      at,
    }) => {
      await stopBeforeTheManifest(at)
      at.write('releases/v1.0.0/state.json', '{"isDraft": true}')
      at.write('view-fails', '')
      const {output} = await at.release({kind: 'resume', tag: 'v1.0.0'})

      expect(output).toContain('gh release view v1.0.0 --json isDraft failed.')
      expect(at.manifest()).toBeNull()
    })

    it('resumes only from the commit it was built from', async ({at}) => {
      await stopBeforeTheManifest(at)
      at.commit('later.txt', 'later\n')
      const {output} = await at.release({kind: 'resume', tag: 'v1.0.0'})

      expect(output).toContain('isn’t a clean copy')
      expect(at.manifest()).toBeNull()
    })

    it('signs nothing on --resume when the published files aren’t the ones built here', async ({
      at,
    }) => {
      await stopBeforeTheManifest(at)
      at.write('releases/v1.0.0/assets/unimatrix-zero.asar', 'someone else’s')
      at.write('calls.log', '')
      const {output} = await at.release({kind: 'resume', tag: 'v1.0.0'})

      expect(output).toContain('aren’t the ones built here')
      expect(at.calls()).not.toContain('bw get')
      expect(at.manifest()).toBeNull()
    })
  })

describe
  .skipIf(process.platform === 'win32')
  .concurrent('the release notes', () => {
    it('are the exact text of the version’s file, shown before the release is confirmed', async ({
      at,
    }) => {
      const notes = '\n- You can rename a Tree.\n- “Undo” works again.\n\n'
      await at.first()
      at.commit('release-notes/v1.1.0.md', notes)
      at.git('push', '-q', 'origin', 'main')
      const refused = await at.next('1.1.0', {typed: 'no'})
      const {ok} = await at.next('1.1.0')

      const [shown = ''] = refused.output.split('Release these changes?')
      expect(shown).toContain(`The release notes:\n${notes}`)
      expect(ok).toBe(true)
      expect(at.read('releases/v1.1.0/notes.md')).toBe(notes)
      expect(at.calls()).not.toContain('claude')
    })

    it('stop the release before its review when the file is missing or blank', async ({
      at,
    }) => {
      await at.first()
      const missing = await at.next('1.1.0')
      at.commit('release-notes/v1.1.0.md', ' \n')
      at.git('push', '-q', 'origin', 'main')
      const blank = await at.next('1.1.0')

      expect(missing.output).toContain(
        'release-notes/v1.1.0.md is missing. Write it by hand, or draft it with bun run release:notes 1.1.0. Merge it, then run the release again.'
      )
      expect(blank.output).toContain(
        'release-notes/v1.1.0.md is blank. Write it by hand, or draft it with bun run release:notes 1.1.0 --force. Merge it, then run the release again.'
      )
      expect(missing.output + blank.output).not.toContain('Review what')
      expect(at.has('kept/v1.1.0')).toBe(false)
      expect(at.git('tag', '--list', 'v1.1.0')).toBe('')
    })

    it('need no file for the first release or a shell', async ({at}) => {
      await at.first()
      await at.release({kind: 'shell'})

      expect(at.read('releases/v1.0.0/notes.md')).toBe(
        'Unimatrix Zero 1.0.0. The app updates to it by itself.'
      )
      expect(at.read('releases/shell-1/notes.md')).toBe(
        'Installers for shell 1. The app itself is in the `v*` releases.'
      )
    })

    it('stay as they are on GitHub after --resume', async ({at}) => {
      await stopBeforeTheManifest(at)
      at.write('releases/v1.0.0/state.json', '{"isDraft": true}')
      at.write('releases/v1.0.0/notes.md', 'Edited on GitHub.')
      const {output} = await at.release({kind: 'resume', tag: 'v1.0.0'})

      expect(output).toContain('v1.0.0 is out.')
      expect(at.published('v1.0.0')?.isDraft).toBe(false)
      expect(at.read('releases/v1.0.0/notes.md')).toBe('Edited on GitHub.')
    })
  })

describe
  .skipIf(process.platform === 'win32')
  .concurrent('drafting the release notes', () => {
    it('gives Claude the PRs merged since the last bundle, and commits nothing', async ({
      at,
    }) => {
      const before = at.git('rev-parse', 'HEAD')
      await at.first()
      const byPr = at.commit('rename.txt', 'one\n')
      const samePr = at.commit('rename.txt', 'two\n')
      const openPr = at.commit('open.txt', 'open\n')
      const head = at.commit('alone.txt', 'alone\n')

      const rename = {
        number: 7,
        title: 'Rename a Tree',
        body: 'Double-click its title.',
        merged: true,
      }

      at.write(
        'prs.json',
        JSON.stringify({
          [before]: [{...rename, number: 6, title: 'Already released'}],
          [byPr]: [rename],
          [samePr]: [rename],
          [openPr]: [{...rename, number: 8, title: 'Unmerged', merged: false}],
        })
      )
      const {ok} = await at.draft('1.1.0')

      const asked = at.read('claude-asked')
      expect(ok).toBe(true)
      expect(at.read('repo/release-notes/v1.1.0.md')).toBe(
        'You can rename a Tree.\n'
      )
      expect(
        asked.split('Rename a Tree\n\nDouble-click its title.')
      ).toHaveLength(2)
      expect(asked).toContain('Change open.txt')
      expect(asked).toContain('Change alone.txt')
      expect(asked).not.toContain('Change rename.txt')
      expect(asked).not.toContain('Already released')
      expect(asked).not.toContain('Unmerged')
      expect(at.git('rev-parse', 'HEAD')).toBe(head)
      expect(at.git('diff', '--cached', '--name-only')).toBe('')
    })

    it('gives Claude no tools, and no way for a PR to attach a file', async ({
      at,
    }) => {
      await at.first()
      const commit = at.commit('more.txt', 'more\n')
      at.write(
        'prs.json',
        JSON.stringify({
          [commit]: [
            {
              number: 7,
              title: 'See @/etc/passwd',
              body: 'And @~/.ssh/id_ed25519',
              merged: true,
            },
          ],
        })
      )
      await at.draft('1.1.0')

      const args = at.read('claude-args').split('\n')
      expect(args[args.indexOf('--tools') + 1]).toBe('')
      expect(args).toContain('--strict-mcp-config')
      expect(args).not.toContain('--mcp-config')
      expect(args).toContain('--restricted')
      expect(at.read('claude-asked')).toContain('/etc/passwd')
      expect(at.read('claude-asked')).not.toContain('@')
      expect(at.read('claude-sees')).toBe('')
      expect(fs.existsSync(at.read('claude-folder').trim())).toBe(false)
    })

    it('replaces a file that exists only with --force', async ({at}) => {
      await at.first()
      at.write('repo/release-notes/v1.1.0.md', 'Mine.\n')
      const refused = await at.draft('1.1.0')
      const kept = at.read('repo/release-notes/v1.1.0.md')
      const asked = at.calls().includes('claude')
      await at.draft('1.1.0', {force: true})

      expect(refused.ok).toBe(false)
      expect(refused.output).toContain(
        'release-notes/v1.1.0.md already exists. Edit it, or replace it with a new draft: bun run release:notes 1.1.0 --force'
      )
      expect(kept).toBe('Mine.\n')
      expect(asked).toBe(false)
      expect(at.read('repo/release-notes/v1.1.0.md')).toBe(
        'You can rename a Tree.\n'
      )
    })

    it.for([
      ['missing', '`claude` isn’t installed, or isn’t on your PATH.'],
      ['failing', '`claude` failed.\nPlease run /login'],
      ['empty-handed', '`claude` answered with nothing.'],
    ] as const)(
      'keeps the file and says what to do when claude is %s',
      async ([how, why], {at}) => {
        await at.first()
        at.write('repo/release-notes/v1.1.0.md', 'Mine.\n')
        at.write(
          'claude-answers',
          how === 'failing' ? 'Please run /login' : ' \n'
        )

        if (how === 'failing') at.write('claude-fails', '')

        const {ok, output} = await at.draft('1.1.0', {
          force: true,
          ...(how === 'missing' && {searched: at.withoutClaude()}),
        })

        expect(ok).toBe(false)
        expect(output).toContain(
          `${why}\nNo draft was written. You can write release-notes/v1.1.0.md by hand instead.`
        )
        expect(at.read('repo/release-notes/v1.1.0.md')).toBe('Mine.\n')
      }
    )

    it('says the first release needs no notes file', async ({at}) => {
      at.write('repo/release-notes/v1.0.0.md', 'Mine.\n')
      const {ok, output} = await at.draft('1.0.0')

      expect(ok).toBe(false)
      expect(output).toContain(
        'There is no manifest yet, and the first release needs no notes file.'
      )
      expect(at.read('repo/release-notes/v1.0.0.md')).toBe('Mine.\n')
    })
  })

describe
  .skipIf(process.platform === 'win32')
  .concurrent('the signing key', () => {
    it('stays out of every argument, environment and file', async ({at}) => {
      at.write(
        'repo/.git/hooks/reference-transaction',
        '#!/bin/sh\nenv >> "$FAKE_HOME/calls.log"\n',
        0o755
      )
      await at.first()
      const secret = at.keys.secret.split('\n')[1] ?? ''
      fs.rmSync(path.join(at.home, 'key.pem'))

      const files = fs
        .readdirSync(at.home, {recursive: true, withFileTypes: true})
        .filter(entry => entry.isFile())
        .map(entry => path.join(entry.parentPath, entry.name))

      expect(at.manifest()?.sequence).toBe(1)
      expect(
        files.filter(file => fs.readFileSync(file, 'latin1').includes(secret))
      ).toEqual([])
    })
  })

describe.skipIf(process.platform === 'win32')('publishing the site', () => {
  it('keeps the released manifest as it was and drops files the site no longer has', async ({
    at,
  }) => {
    await at.first()
    const released = at.pagesManifest()

    at.publishSite({'index.html': 'one', 'old.js': 'old', '.nojekyll': ''})
    at.publishSite({'index.html': 'two', 'themes/index.html': 'themes'})

    expect(at.pagesManifest()).toBe(released)
    expect(at.pages()).toEqual([
      'index.html',
      'manifest.json',
      'themes/index.html',
    ])
  })

  it('works before the first release, which then keeps the site', async ({
    at,
  }) => {
    at.publishSite({'index.html': 'one', '.nojekyll': ''})
    expect(at.pagesManifest()).toBeNull()

    await at.first()

    expect(at.pages()).toEqual(['.nojekyll', 'index.html', 'manifest.json'])
  })

  it('refuses a site that would bring its own manifest', async ({at}) => {
    await at.first()
    const released = at.pagesManifest()
    const result = at.publishSite({'manifest.json': '{}'})

    expect(result.ok).toBe(false)
    expect(result.output).toContain('only a release may write that')
    expect(at.pagesManifest()).toBe(released)
  })
})
