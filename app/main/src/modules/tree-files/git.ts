import {execFile, spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {pipeline} from 'node:stream/promises'

/**
 * An empty file on every platform; `/dev/null/<hook>` is a real path on
 * Windows.
 */
const NOTHING = '/dev/null'

const MAX_OUTPUT_BYTES = 256 * 1024 * 1024

export const IDENTITY = {
  name: 'Unimatrix Zero',
  email: 'snapshots@unimatrix-zero.invalid',
}

export interface Checkout {
  folder: string
  index: string
  /**
   * The folder whose `.git/info/exclude` applies when not `folder`'s own: a
   * Branch's copy of the Linked folder has no `.git`.
   */
  excludesFrom?: string | null
}

interface GitTarget {
  store: string
  checkout?: Checkout
}

function isFile(file: string) {
  return fs.statSync(file, {throwIfNoEntry: false})?.isFile() ?? false
}

function firstLine(file: string) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/u, 1)[0]?.trim() ?? ''
  } catch {
    return ''
  }
}

/**
 * A git worktree's or a submodule's `.git` is a file naming its git folder,
 * whose `commondir` names the folder it shares with the main repository.
 */
function gitFolderOf(repository: string) {
  const dotGit = path.join(repository, '.git')

  if (!isFile(dotGit)) return dotGit

  const named = /^gitdir:\s*(?<to>.+)$/u.exec(firstLine(dotGit))?.groups?.to

  if (named === undefined) return null

  const own = path.resolve(repository, named)
  const common = firstLine(path.join(own, 'commondir'))

  return common === '' ? own : path.resolve(own, common)
}

/**
 * A repository's own excludes, which its `.git` keeps and the store can't
 * see. A parent folder's are never read.
 */
function excludesOf(checkout: Checkout | undefined) {
  if (!checkout) return NOTHING

  const folder = gitFolderOf(checkout.excludesFrom ?? checkout.folder)

  if (folder === null) return NOTHING

  const file = path.join(folder, 'info', 'exclude')

  return isFile(file) ? file : NOTHING
}

/** `core.hooksPath` names the program file, which holds no hooks (ADR 0014). */
function isolation(program: string, checkout?: Checkout) {
  return [
    '-c',
    `core.hooksPath=${program}`,
    '-c',
    'core.fsmonitor=false',
    '-c',
    `core.excludesFile=${excludesOf(checkout)}`,
    '-c',
    `core.attributesFile=${NOTHING}`,
  ]
}

/** Variables alone name the store, so no `.git` lands in a Working copy. */
function isolated(
  env: NodeJS.ProcessEnv,
  program: string,
  {store, checkout}: GitTarget
): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith('GIT_'))
  )

  return {
    ...inherited,
    ...ownSubPrograms(program),
    GIT_DIR: store,
    ...(checkout && {
      GIT_WORK_TREE: checkout.folder,
      GIT_INDEX_FILE: checkout.index,
    }),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: NOTHING,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: IDENTITY.name,
    GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name,
    GIT_COMMITTER_EMAIL: IDENTITY.email,
  }
}

const WINDOWS_OWN_GITS = ['clangarm64', 'ucrt64'].map(folder =>
  path.join(folder, 'bin', 'git.exe')
)

/**
 * The Windows build's `cmd\git.exe` is a launcher that starts the build's own
 * `git.exe` as a second process. The AI's commands keep the launcher, which
 * puts the build's other programs on `PATH` (ADR 0024).
 */
export function withoutLauncher(program: string, platform = process.platform) {
  if (platform !== 'win32') return program

  const build = path.dirname(path.dirname(program))

  return (
    WINDOWS_OWN_GITS.map(own => path.join(build, own)).find(isFile) ?? program
  )
}

/**
 * Mac and Linux builds look in `/libexec/git-core` unless told; Windows finds
 * its own.
 */
function ownSubPrograms(program: string) {
  if (process.platform === 'win32') return {}

  return {
    GIT_EXEC_PATH: path.join(
      path.dirname(program),
      '..',
      'libexec',
      'git-core'
    ),
  }
}

export type Git = (
  target: GitTarget,
  args: string[],
  input?: string
) => Promise<string>

export function createGit(program: string, env: NodeJS.ProcessEnv): Git {
  const own = withoutLauncher(program)

  return async (target, args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        own,
        [...isolation(program, target.checkout), ...args],
        {
          env: isolated(env, program, target),
          cwd: target.checkout?.folder,
          maxBuffer: MAX_OUTPUT_BYTES,
          windowsHide: true,
        },
        (error, stdout) => {
          if (error) reject(error)
          else resolve(stdout)
        }
      )

      // Unhandled, the broken pipe from a git that exits before reading its
      // input would crash the app; the exit callback reports why.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(input)
    })
}

export interface GitBlobs {
  write: (store: string, blob: string, file: string) => Promise<void>
  start: (store: string, blob: string, bytes: number) => Promise<Buffer>
}

function spawned(
  {program, own}: Record<'program' | 'own', string>,
  env: NodeJS.ProcessEnv,
  target: GitTarget,
  args: string[]
) {
  const child = spawn(own, [...isolation(program, target.checkout), ...args], {
    env: isolated(env, program, target),
    cwd: target.checkout?.folder,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  const stderr: Buffer[] = []
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))

  const exited = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', code => resolve(code))
  })

  return {child, exited, stderr: () => Buffer.concat(stderr).toString('utf8')}
}

/** `createGit` reads output as text, which would garble a binary file. */
export function createGitBlobs(
  program: string,
  env: NodeJS.ProcessEnv
): GitBlobs {
  const own = withoutLauncher(program)

  function catBlob(store: string, blob: string) {
    return spawned({program, own}, env, {store}, ['cat-file', 'blob', blob])
  }

  return {
    async write(store, blob, file) {
      const cat = catBlob(store, blob)
      await pipeline(cat.child.stdout, fs.createWriteStream(file))

      if ((await cat.exited) !== 0) throw new Error(cat.stderr())
    },

    async start(store, blob, bytes) {
      const cat = catBlob(store, blob)
      const chunks: Buffer[] = []
      let read = 0

      for await (const chunk of cat.child.stdout) {
        if (!Buffer.isBuffer(chunk)) continue

        chunks.push(chunk)
        read += chunk.byteLength

        if (read >= bytes) break
      }

      cat.child.kill()
      const code = await cat.exited

      if (read < bytes && code !== 0) throw new Error(cat.stderr())

      return Buffer.concat(chunks).subarray(0, bytes)
    },
  }
}

export type GitEntries = (
  target: GitTarget,
  args: string[],
  most: number
) => Promise<string[]>

/**
 * The NUL-separated entries a command prints, read up to one past `most`, so
 * a folder of millions stops early.
 */
export function createGitEntries(
  program: string,
  env: NodeJS.ProcessEnv
): GitEntries {
  const own = withoutLauncher(program)

  return async (target, args, most) => {
    const run = spawned({program, own}, env, target, args)
    const entries: string[] = []
    let rest = ''

    // Keeps a name whose bytes span two chunks whole.
    run.child.stdout.setEncoding('utf8')

    for await (const chunk of run.child.stdout) {
      const parts = `${rest}${String(chunk)}`.split('\0')
      rest = parts.pop() ?? ''
      entries.push(...parts)

      if (entries.length > most) break
    }

    run.child.kill()
    const code = await run.exited

    if (entries.length > most) return entries.slice(0, most + 1)

    if (code !== 0) throw new Error(run.stderr())

    return rest === '' ? entries : [...entries, rest]
  }
}
