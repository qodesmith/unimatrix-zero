import type {Database} from '#modules/database/main'
import type {Desktop} from './main'
import type {HostCommand} from '@uz/contract/host'

import {openDatabase, schema} from '#modules/database/main'
import {createTrees} from '#modules/trees/main'
import {createTurns} from '#modules/turns/main'
import {GIB, MIB} from '@uz/contract/sizes'
import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import {eq} from 'drizzle-orm'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, inject, it} from 'vitest'

import {createTreeFiles, storesFolderOf} from './main'
import {removeFolder} from './test-cleanup'

const migrationsFolder = path.resolve(import.meta.dirname, '../../../drizzle')

let db: Database
let root: string
let userData: string
let hostCommands: HostCommand[]
let snapshots: Promise<void>[]
let failures: unknown[]
let foldersChanged: string[]
let gitProgram: string
let picked: string | null
let treeFiles: ReturnType<typeof createTreeFiles>
let turns: ReturnType<typeof createTurns>
let treeId: string
let free: number
let appFree: number
let freeAsked: string[]

function unused(): never {
  throw new Error('These tests open no file')
}

const desktop: Desktop = {
  platform: process.platform,
  editor: () => null,
  openWithDefaultApp: unused,
  openInBrowser: unused,
  openInEditor: unused,
  quickLook: unused,
  reveal: unused,
  pickSaveFile: unused,
  pickFolder: async () => picked,
  pickFile: async () => null,
  thumbnail: unused,
}

function newTreeFiles(mostLinkedFiles?: number) {
  return createTreeFiles({
    db,
    userData,
    tempDir: path.join(root, 'no-copies'),
    desktop,
    publish: () => undefined,
    onFailure: error => failures.push(error),
    gitProgram: () => gitProgram,
    onWaitingForGit: () => undefined,
    onFolderChanged: changed => foldersChanged.push(changed),
    mostLinkedFiles,
    freeSpace: async folder => {
      freeAsked.push(folder)

      return folder === userData ? appFree : free
    },
  })
}

beforeEach(() => {
  db = openDatabase({file: ':memory:', migrationsFolder})
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-linked-'))
  )
  userData = path.join(root, 'user-data')
  fs.mkdirSync(userData)
  hostCommands = []
  snapshots = []
  failures = []
  foldersChanged = []
  picked = null
  gitProgram = inject('gitProgram')
  free = 100 * GIB
  appFree = 100 * GIB
  freeAsked = []

  treeFiles = newTreeFiles()

  turns = createTurns({
    db,
    publish: () => undefined,
    hosts: {
      ready: () => true,
      signedOut: () => false,
      wontStart: () => false,
      send: (_provider, command) => hostCommands.push(command),
    },
    vendorProgramFor: () => ({program: null, configDir: '/config'}),
    workingCopyFor: treeFiles.claimWorkingCopy,
    onRepliesDeleted: treeFiles.repliesDeleted,
    compactionSettingsFor: () => ({auto: true, threshold: null}),
    permissionMode: () => 'full-access',
    platform: 'darwin',
    sandboxFolders: {
      hiddenFolders: [],
      treesFolder: path.join(userData, 'trees'),
      workingCopiesFolder: path.join(userData, 'working-copies'),
    },
    listedModels: () => [],
    attachmentDirs: {
      store: path.join(userData, 'attachments'),
      links: path.join(userData, 'tree-attachments'),
    },
    now: () => new Date(),
    onTurnsChanged: () => undefined,
    onReplyFinished: finished =>
      snapshots.push(treeFiles.replyFinished(finished)),
    toolLibrariesFor: () => ({skills: [], skillRoots: [], mcpServers: []}),
  })

  treeId = createTrees(db).create(new Date(), '', DEFAULT_TREE_TOOLS).id
})

afterEach(async () => {
  treeFiles.stopWatching()
  // A swap sync started may still be switching files, and fails once `root`
  // is gone.
  await Promise.allSettled(snapshots)
  await treeFiles.withChangedFiles(treeId, [])
  removeFolder(root)
})

function userGit(folder: string, ...args: string[]) {
  const program = inject('gitProgram')

  return execFileSync(program, args, {
    cwd: folder,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: root,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'User',
      GIT_AUTHOR_EMAIL: 'user@example.invalid',
      GIT_COMMITTER_NAME: 'User',
      GIT_COMMITTER_EMAIL: 'user@example.invalid',
      ...(process.platform === 'win32'
        ? {}
        : {
            GIT_EXEC_PATH: path.join(
              path.dirname(program),
              '..',
              'libexec',
              'git-core'
            ),
          }),
    },
  })
}

function write(folder: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(folder, ...name.split('/'))
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, text)
  }
}

function newFolder(name: string) {
  const folder = path.join(root, name)
  fs.mkdirSync(folder, {recursive: true})

  return folder
}

function userProject() {
  const folder = newFolder('project')

  userGit(folder, 'init', '--quiet', '--template=', '--initial-branch=main')
  write(folder, {
    'README.md': 'Hello',
    'src/app.js': 'one',
    'src/.gitignore': 'generated.js\n',
    '.gitignore': '*.log\n',
  })
  userGit(folder, 'add', '--all')
  userGit(folder, 'commit', '--quiet', '-m', 'First')
  write(folder, {
    'README.md': 'Hello, staged',
    'src/app.js': 'two, not staged',
    'notes.txt': 'untracked',
    'src/generated.js': 'nested ignore',
    'debug.log': 'root ignore',
    'secret.env': 'excluded',
    'node_modules/dep/index.js': 'default exclude',
  })
  userGit(folder, 'add', 'README.md')
  write(folder, {'.git/info/exclude': 'secret.env\n'})

  return folder
}

function bytesIn(folder: string) {
  return Object.fromEntries(
    fs
      .readdirSync(folder, {recursive: true, encoding: 'utf8'})
      .toSorted((a, b) => a.localeCompare(b))
      .map(entry => {
        const file = path.join(folder, entry)

        return [
          entry,
          fs.statSync(file).isDirectory() ? null : fs.readFileSync(file),
        ]
      })
  )
}

function gitState(folder: string) {
  return {
    status: userGit(folder, 'status', '--porcelain=v2', '--branch'),
    staged: userGit(folder, 'diff', '--cached', '--name-status'),
    head: userGit(folder, 'rev-parse', 'HEAD'),
    branches: userGit(folder, 'branch', '--list'),
    refs: userGit(folder, 'for-each-ref'),
    index: fs.readFileSync(path.join(folder, '.git', 'index')),
  }
}

function send(parentReplyId: string | null) {
  const sent = turns.sendPrompt({
    model: {provider: 'claude', model: 'fake'},
    treeId,
    parentReplyId,
    text: 'Hi',
  })

  if (!sent) throw new Error('The Reply it answers is gone')

  return sent.reply.id
}

function startOf(replyId: string) {
  const command = hostCommands.findLast(
    sent => sent.type === 'reply.start' && sent.request.replyId === replyId
  )

  return command?.type === 'reply.start' ? command.request : null
}

async function started(replyId: string) {
  await expect.poll(() => startOf(replyId)).not.toBeNull()

  const request = startOf(replyId)

  if (!request) throw new Error('It never started')

  return request
}

async function finish(
  replyId: string,
  status: 'complete' | 'failed' = 'complete'
) {
  turns.hostEvent('claude', {
    type: 'RUN_FINISHED',
    status,
    treeId,
    replyId,
  })
  await Promise.all(snapshots)
}

async function filesOf(replyId: string) {
  const listed = await treeFiles.listFiles(treeId, replyId)

  return listed?.files.map(({path: filePath, change}) => ({
    path: filePath,
    change,
  }))
}

async function describedIn(replyId: string, filePath: string) {
  const listed = await treeFiles.listFiles(treeId, replyId)
  const file = listed?.files.find(one => one.path === filePath)

  return file ? treeFiles.describeFile(file.id) : null
}

async function changedBy(replyId: string) {
  const [reply] = await treeFiles.withChangedFiles(
    treeId,
    turns.list(treeId).replies.filter(one => one.id === replyId)
  )

  return reply?.files.map(({path: filePath, change}) => ({
    path: filePath,
    change,
  }))
}

function linkedFolder() {
  return createTrees(db).get(treeId)?.linkedFolder ?? null
}

async function workIn(folder: string | null, replyId: string | null = null) {
  return treeFiles.workInFolder({treeId, replyId, folder})
}

async function aiWritesFirst() {
  const first = send(null)
  const {workingCopy} = await started(first)
  write(workingCopy, {'plan.md': 'A plan', 'node_modules/x/index.js': 'x'})
  await finish(first)

  return {first, workingCopy}
}

it('works in any folder, git or not, as it is, when the Tree has no files yet', async () => {
  const project = userProject()

  expect(await workIn(project)).toBe('linked')
  expect(linkedFolder()).toEqual({
    path: project,
    replyId: null,
    sync: false,
    syncFailure: null,
  })

  const first = send(null)
  const request = await started(first)

  expect(request.workingCopy).toBe(project)
  expect(request.linkedFolder).toBe(project)
  expect(fs.existsSync(path.join(userData, 'trees', treeId))).toBe(false)
  expect(await filesOf(first)).toEqual([
    {path: '.gitignore', change: null},
    {path: 'README.md', change: null},
    {path: 'notes.txt', change: null},
    {path: 'src/.gitignore', change: null},
    {path: 'src/app.js', change: null},
  ])

  write(project, {'notes.txt': 'the AI was here'})
  await finish(first)

  expect(await changedBy(first)).toEqual([
    {path: 'notes.txt', change: 'edited'},
  ])
  expect(linkedFolder()).toEqual({
    path: project,
    replyId: first,
    sync: false,
    syncFailure: null,
  })
  expect(failures).toEqual([])
})

it('lists only what the AI changed in the folder when its first Reply failed and a new Prompt replaced it', async () => {
  const project = userProject()
  await workIn(project)
  const failed = send(null)
  await started(failed)
  await finish(failed, 'failed')

  const first = send(null)
  expect((await started(first)).workingCopy).toBe(project)
  write(project, {'notes.txt': 'the AI was here'})
  await finish(first)

  expect(await changedBy(first)).toEqual([
    {path: 'notes.txt', change: 'edited'},
  ])
})

it('never touches the user’s staging area, branch or git status', async () => {
  const project = userProject()
  const before = gitState(project)

  await workIn(project)
  const first = send(null)
  await started(first)
  await finish(first)

  expect(gitState(project)).toEqual(before)
  expect(userGit(project, 'status', '--porcelain')).toBe(
    [
      'M  README.md',
      ' M src/app.js',
      '?? node_modules/',
      '?? notes.txt',
      '',
    ].join('\n')
  )
})

it('leaves out what the .git/info/exclude of the repository a git worktree belongs to names', async () => {
  const project = userProject()
  const worktree = path.join(root, 'worktree')
  userGit(project, 'worktree', 'add', '--quiet', '-b', 'side', worktree)
  write(worktree, {'secret.env': 'excluded', 'kept.txt': 'kept'})

  await workIn(worktree)
  const first = send(null)
  await started(first)

  expect(await filesOf(first)).toEqual([
    {path: '.gitignore', change: null},
    {path: 'README.md', change: null},
    {path: 'kept.txt', change: null},
    {path: 'src/.gitignore', change: null},
    {path: 'src/app.js', change: null},
  ])
})

it('puts the Thread of a Tree with no files in the folder, and gives a new Branch its own Working copy', async () => {
  const first = send(null)
  const own = (await started(first)).workingCopy
  await finish(first)
  const project = userProject()

  expect(await workIn(project, first)).toBe('linked')
  expect(fs.existsSync(own)).toBe(false)

  const next = send(first)
  expect((await started(next)).workingCopy).toBe(project)
  write(project, {'plan.md': 'In the folder'})
  await finish(next)

  const fork = send(first)
  const forked = await started(fork)
  write(forked.workingCopy, {'plan.md': 'In a copy'})
  await finish(fork)

  expect(await describedIn(next, 'plan.md')).toMatchObject({
    onDisk: true,
    inLinkedFolder: true,
  })
  expect(await describedIn(fork, 'plan.md')).toMatchObject({
    onDisk: true,
    inLinkedFolder: false,
  })

  expect(forked.workingCopy).not.toBe(project)
  expect(forked.workingCopy.startsWith(userData)).toBe(true)
  expect(forked.linkedFolder).toBe(project)
  expect(forked.systemPrompt).toContain(`the user’s folder ${project}`)
})

it('gives a Branch beside the first Reply in the folder the folder’s files as linked, and counts its changes from them', async () => {
  const first = send(null)
  await started(first)
  await finish(first)
  const project = userProject()
  await workIn(project, first)
  const inFolder = send(first)
  await started(inFolder)
  write(project, {'notes.txt': 'the AI was here'})
  await finish(inFolder)

  const beside = send(first)
  const {workingCopy} = await started(beside)
  write(workingCopy, {'plan.md': 'A plan'})
  await finish(beside)

  expect(fs.readFileSync(path.join(workingCopy, 'notes.txt'), 'utf8')).toBe(
    'untracked'
  )
  expect(await changedBy(beside)).toEqual([
    {path: 'plan.md', change: 'created'},
  ])
})

it('gives a Retry of the first Reply in the folder, once the Thread there moved on, the folder’s files as linked', async () => {
  const project = userProject()
  await workIn(project)
  const first = send(null)
  await started(first)
  await finish(first, 'failed')
  const next = send(first)
  await started(next)
  write(project, {'notes.txt': 'the AI was here'})
  await finish(next)

  turns.retry(treeId, first)
  await expect
    .poll(
      () =>
        hostCommands.filter(
          sent => sent.type === 'reply.start' && sent.request.replyId === first
        ).length
    )
    .toBe(2)
  const {workingCopy} = await started(first)
  write(workingCopy, {'plan.md': 'A plan'})
  await finish(first)

  expect(workingCopy).not.toBe(project)
  expect(fs.readFileSync(path.join(workingCopy, 'notes.txt'), 'utf8')).toBe(
    'untracked'
  )
  expect(await changedBy(first)).toEqual([{path: 'plan.md', change: 'created'}])
})

it('moves the Tree’s files into an empty folder, one way, and the Thread goes on there', async () => {
  const {first, workingCopy} = await aiWritesFirst()
  const empty = newFolder('empty')

  expect(await workIn(empty)).toBe('linked')
  expect(fs.readdirSync(empty).toSorted()).toEqual(['node_modules', 'plan.md'])
  expect(fs.existsSync(workingCopy)).toBe(false)

  const next = send(first)
  expect((await started(next)).workingCopy).toBe(empty)
  write(empty, {'plan.md': 'A better plan'})
  await finish(next)

  expect(await changedBy(next)).toEqual([{path: 'plan.md', change: 'edited'}])
})

function newRepository() {
  const folder = newFolder('repository')
  userGit(folder, 'init', '--quiet', '--initial-branch=main')

  return {folder, git: () => bytesIn(path.join(folder, '.git'))}
}

it('moves the Tree’s files into a folder holding only a new git repository, and leaves its .git as it was', async () => {
  const {first} = await aiWritesFirst()
  const repository = newRepository()
  const before = repository.git()

  expect(await workIn(repository.folder)).toBe('linked')
  expect(fs.readdirSync(repository.folder).toSorted()).toEqual([
    '.git',
    'node_modules',
    'plan.md',
  ])

  const next = send(first)
  expect((await started(next)).workingCopy).toBe(repository.folder)
  await finish(next)

  expect(repository.git()).toEqual(before)
})

it('refuses a folder holding only a new git repository for a Tree whose files hold a .git too, and changes nothing', async () => {
  const {workingCopy} = await aiWritesFirst()
  write(workingCopy, {'.git/HEAD': 'the AI’s own'})
  const repository = newRepository()
  const before = repository.git()

  expect(await workIn(repository.folder)).toBe('not-empty')
  expect(repository.git()).toEqual(before)
  expect(fs.readFileSync(path.join(workingCopy, '.git/HEAD'), 'utf8')).toBe(
    'the AI’s own'
  )
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'leaves a new git repository’s .git in its folder when the Tree’s files can’t all be moved there',
  async () => {
    const {workingCopy} = await aiWritesFirst()
    write(workingCopy, {'locked/file.txt': 'x'})
    fs.chmodSync(path.join(workingCopy, 'locked'), 0o555)
    const repository = newRepository()
    const before = repository.git()

    try {
      await expect(workIn(repository.folder)).rejects.toThrow(
        'The Tree’s files couldn’t be put in that folder, so the Tree still works where it did. Try again, or pick another folder.'
      )
    } finally {
      fs.chmodSync(path.join(workingCopy, 'locked'), 0o755)
    }

    expect(fs.readdirSync(repository.folder)).toEqual(['.git'])
    expect(repository.git()).toEqual(before)
    expect(fs.readdirSync(workingCopy).toSorted()).toEqual([
      'locked',
      'node_modules',
      'plan.md',
    ])
  }
)

it('keeps what the folder’s .git/info/exclude leaves out of a Branch’s Snapshots, though the Branch gets the file', async () => {
  const project = userProject()
  await workIn(project)
  const first = send(null)
  await started(first)
  await finish(first)
  const inFolder = send(first)
  await started(inFolder)
  await finish(inFolder)

  const branch = send(first)
  const {workingCopy} = await started(branch)
  await finish(branch)

  expect(workingCopy).not.toBe(project)
  expect(fs.existsSync(path.join(workingCopy, 'secret.env'))).toBe(true)
  expect(await filesOf(branch)).not.toContainEqual(
    expect.objectContaining({path: 'secret.env'})
  )
  expect(await filesOf(branch)).toContainEqual(
    expect.objectContaining({path: 'notes.txt'})
  )
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'leaves the Tree and its files as they were when its files can’t be moved',
  async () => {
    const {first, workingCopy} = await aiWritesFirst()
    const empty = newFolder('empty')
    fs.chmodSync(workingCopy, 0o555)

    try {
      await expect(workIn(empty)).rejects.toThrow(
        'The Tree’s files couldn’t be put in that folder, so the Tree still works where it did. Try again, or pick another folder.'
      )
    } finally {
      fs.chmodSync(workingCopy, 0o755)
    }

    expect(linkedFolder()).toBeNull()
    expect(fs.readdirSync(empty)).toEqual([])
    expect(fs.readdirSync(workingCopy).toSorted()).toEqual([
      'node_modules',
      'plan.md',
    ])

    const next = send(first)

    expect((await started(next)).workingCopy).toBe(workingCopy)
  }
)

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'fails a Prompt sent while its Thread’s files were being put in a folder that couldn’t take them',
  async () => {
    const {first} = await aiWritesFirst()
    const next = send(first)
    await started(next)
    await finish(next)
    const empty = newFolder('empty')
    fs.chmodSync(empty, 0o555)

    const linking = workIn(empty, first)

    // Checked every event loop turn: expect.poll's interval can miss the link
    // before its move fails.
    while (linkedFolder() === null) {
      await new Promise(resolve => {
        setImmediate(resolve)
      })
    }

    const waiting = send(first)

    try {
      await expect(linking).rejects.toThrow(
        'The Tree’s files couldn’t be put in that folder, so the Tree still works where it did. Try again, or pick another folder.'
      )
    } finally {
      fs.chmodSync(empty, 0o755)
    }

    await expect
      .poll(
        () =>
          turns.list(treeId).replies.find(reply => reply.id === waiting)
            ?.failure
      )
      .toEqual({
        code: 'working-copy-failed',
        message:
          'The Tree’s files moved while this Reply waited for them. Retry to try again.',
      })
    expect(startOf(waiting)).toBeNull()
    expect(linkedFolder()).toBeNull()
  }
)

it('fails a Prompt sent once the Linked folder is gone, saying how to go on, without making the folder again or reporting a fault', async () => {
  const project = userProject()
  await workIn(project)
  const first = send(null)
  await started(first)
  await finish(first)
  fs.renameSync(project, path.join(root, 'moved'))

  const next = send(first)

  await expect
    .poll(
      () => turns.list(treeId).replies.find(reply => reply.id === next)?.failure
    )
    .toEqual({
      code: 'working-copy-failed',
      message: `The folder ${project} is gone. Put it back, then Retry.`,
    })
  await Promise.all(snapshots)
  expect(startOf(next)).toBeNull()
  expect(fs.existsSync(project)).toBe(false)
  expect(failures).toEqual([])
})

it('checks out the Snapshot of a Thread whose Reply no Working copy holds, and leaves the newer Reply’s Working copy as it was', async () => {
  const {first} = await aiWritesFirst()
  const next = send(first)
  const {workingCopy: nextCopy} = await started(next)
  write(nextCopy, {'plan.md': 'A later plan'})
  await finish(next)
  const empty = newFolder('empty')

  expect(await workIn(empty, first)).toBe('linked')
  expect(fs.readFileSync(path.join(empty, 'plan.md'), 'utf8')).toBe('A plan')
  expect(fs.readFileSync(path.join(nextCopy, 'plan.md'), 'utf8')).toBe(
    'A later plan'
  )

  const again = send(first)

  expect((await started(again)).workingCopy).toBe(empty)
})

it('refuses a folder that isn’t empty for a Tree that has files, and changes nothing', async () => {
  const {workingCopy} = await aiWritesFirst()
  const project = userProject()
  const before = fs.readdirSync(project).toSorted()

  expect(await workIn(project)).toBe('not-empty')
  expect(linkedFolder()).toBeNull()
  expect(fs.readdirSync(project).toSorted()).toEqual(before)
  expect(fs.readdirSync(workingCopy)).toContain('plan.md')
})

it('picks the folder with the user when none is given, and does nothing when they cancel', async () => {
  expect(await workIn(null)).toBe('canceled')
  expect(linkedFolder()).toBeNull()

  picked = newFolder('picked')

  expect(await workIn(null)).toBe('linked')
  expect(linkedFolder()?.path).toBe(picked)
})

const APP_FOLDER =
  'That folder holds Unimatrix Zero’s own files. Pick a folder of your own.'

const NOT_A_FOLDER = 'That isn’t a folder Unimatrix Zero can open.'

it.each([
  [
    'a folder inside the app’s own data',
    () => newFolder('user-data/inside'),
    APP_FOLDER,
  ],
  ['the folder holding the app’s data', () => root, APP_FOLDER],
  ['a file', () => path.join(userProject(), 'README.md'), NOT_A_FOLDER],
  ['a folder that is gone', () => path.join(root, 'gone'), NOT_A_FOLDER],
])('refuses %s', async (_name, folder, message) => {
  await expect(workIn(folder())).rejects.toThrow(message)
  expect(linkedFolder()).toBeNull()
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'refuses a folder the app can’t read',
  async () => {
    const locked = newFolder('locked')
    fs.chmodSync(locked, 0o000)

    try {
      await expect(workIn(locked)).rejects.toThrow(
        'That isn’t a folder Unimatrix Zero can open.'
      )
    } finally {
      fs.chmodSync(locked, 0o755)
    }

    expect(linkedFolder()).toBeNull()
  }
)

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'refuses a folder holding a file the app can’t read, and keeps no index for it',
  async () => {
    const project = newFolder('project')
    write(project, {'notes.txt': 'kept', 'secret.txt': 'locked'})
    fs.chmodSync(path.join(project, 'secret.txt'), 0o000)

    try {
      await expect(workIn(project)).rejects.toThrow(
        'Unimatrix Zero couldn’t keep a copy of that folder’s files. Try again, or pick another folder.'
      )
    } finally {
      fs.chmodSync(path.join(project, 'secret.txt'), 0o644)
    }

    expect(linkedFolder()).toBeNull()
    expect(failures).toHaveLength(1)
    expect(
      fs.readdirSync(
        path.join(storesFolderOf(userData), `${treeId}.git`, 'uz-indexes')
      )
    ).toEqual([])
  }
)

it('refuses a folder another Tree works in, or one inside it', async () => {
  const project = userProject()
  const other = createTrees(db).create(new Date(), '', DEFAULT_TREE_TOOLS).id
  await treeFiles.workInFolder({treeId: other, replyId: null, folder: project})

  await expect(workIn(path.join(project, 'src'))).rejects.toThrow(
    'Another Tree already works in that folder. Pick another folder.'
  )
})

it('refuses while a Reply is being written, and once the Tree works in a folder', async () => {
  const first = send(null)
  await started(first)

  await expect(workIn(newFolder('a'))).rejects.toThrow(
    'The AI is writing a Reply in this Tree. Try again once it finishes.'
  )

  await finish(first)
  await workIn(newFolder('b'))

  await expect(workIn(newFolder('c'))).rejects.toThrow(
    'This Tree already works in a folder.'
  )
})

it('refuses a folder with too many files after the excludes, counting none they leave out', async () => {
  treeFiles = newTreeFiles(10)
  const large = newFolder('large')
  const many = Array.from({length: 11}, (_, at) => at)

  fs.mkdirSync(path.join(large, 'node_modules'))

  for (const at of many) {
    fs.writeFileSync(path.join(large, 'node_modules', String(at)), '')
  }

  expect(await workIn(large)).toBe('linked')

  const tooLarge = newFolder('too-large')
  fs.mkdirSync(path.join(tooLarge, 'files'))

  for (const at of many) {
    fs.writeFileSync(path.join(tooLarge, 'files', String(at)), '')
  }

  const other = createTrees(db).create(new Date(), '', DEFAULT_TREE_TOOLS).id

  await expect(
    treeFiles.workInFolder({treeId: other, replyId: null, folder: tooLarge})
  ).rejects.toThrow(/more than 10 files/u)
})

it('passes the folder’s own CLAUDE.md and AGENTS.md to the AI, never a parent folder’s', async () => {
  write(root, {'CLAUDE.md': 'PARENT-WORD'})
  const project = userProject()
  write(project, {'CLAUDE.md': 'Use tabs.', 'AGENTS.md': 'Run the tests.'})

  await workIn(project)
  const first = send(null)
  const {systemPrompt} = await started(first)

  expect(systemPrompt).toContain(
    '## CLAUDE.md\n\nUse tabs.\n\n## AGENTS.md\n\nRun the tests.'
  )
  expect(systemPrompt).not.toContain('PARENT-WORD')
})

async function deleteTurn(replyId: string) {
  const prompt = db
    .select({id: schema.replies.promptId})
    .from(schema.replies)
    .where(eq(schema.replies.id, replyId))
    .get()

  if (!prompt) throw new Error('No Prompt')

  turns.deletePrompt(treeId, prompt.id)
  await new Promise(resolve => {
    setImmediate(resolve)
  })
}

it('keeps the folder, byte for byte, when the Thread in it is deleted', async () => {
  const project = userProject()
  await workIn(project)
  const first = send(null)
  await started(first)
  await finish(first)
  const before = bytesIn(project)

  await deleteTurn(first)

  expect(bytesIn(project)).toEqual(before)
  expect(linkedFolder()?.path).toBe(project)
})

async function twoThreads() {
  const {first} = await aiWritesFirst()
  const project = newFolder('project')
  await workIn(project)

  const inFolder = send(first)
  await started(inFolder)
  write(project, {'a.txt': 'A'})
  await finish(inFolder)

  const fork = send(first)
  const forkCopy = (await started(fork)).workingCopy
  write(forkCopy, {'b.txt': 'B', 'plan.md': 'B plan'})
  await finish(fork)

  return {first, project, inFolder, fork, forkCopy}
}

async function noThreadInFolder() {
  const threads = await twoThreads()
  await deleteTurn(threads.inFolder)

  return threads
}

function textsIn(folder: string) {
  return Object.fromEntries(
    Object.entries(bytesIn(folder)).map(([entry, bytes]) => [
      entry.split(path.sep).join('/'),
      bytes?.toString() ?? null,
    ])
  )
}

function changesOf(files: {path: string; change: string}[] | undefined) {
  return files?.map(({path: filePath, change}) => ({path: filePath, change}))
}

/** Holds the first swap's switch of the folder's files, then fails it. */
function holdSwitch() {
  const held = path.join(userData, 'switch-held')
  const failed = path.join(userData, 'switch-failed')
  const holding = path.join(userData, 'holding-git')
  fs.writeFileSync(
    holding,
    `#!/bin/sh
for arg; do
  if [ "$arg" = --reset ] && [ ! -f "${held}" ]; then
    : > "${held}"
    while [ ! -f "${failed}" ] && [ -d "${userData}" ]; do sleep 0.01; done
    exit 1
  fi
done
exec "${gitProgram}" "$@"
`,
    {mode: 0o755}
  )
  gitProgram = holding

  return {
    held: () => fs.existsSync(held),
    fail: () => {
      fs.writeFileSync(failed, '')
    },
  }
}

describe('Put this Thread in the folder', () => {
  it('snapshots the folder, replaces its files with the Thread’s, keeps what Snapshots leave out, and the Thread’s Working copy goes', async () => {
    const {project, inFolder, fork, forkCopy} = await twoThreads()

    await treeFiles.putThreadInFolder(treeId, fork)

    expect(textsIn(project)).toEqual({
      'b.txt': 'B',
      node_modules: null,
      'node_modules/x': null,
      'node_modules/x/index.js': 'x',
      'plan.md': 'B plan',
    })
    expect(linkedFolder()?.replyId).toBe(fork)
    expect(fs.existsSync(forkCopy)).toBe(false)

    const next = send(fork)
    expect((await started(next)).workingCopy).toBe(project)

    const back = send(inFolder)
    const outgoing = (await started(back)).workingCopy

    expect(outgoing).not.toBe(project)
    expect(outgoing.startsWith(`${userData}${path.sep}`)).toBe(true)
    expect(textsIn(outgoing)).toMatchObject({'a.txt': 'A', 'plan.md': 'A plan'})
    expect(failures).toEqual([])
  })

  it('makes hand edits in the folder a User edit on the Thread that leaves it, its next Reply counting from them', async () => {
    const {project, inFolder, fork} = await twoThreads()
    write(project, {'a.txt': 'A, by hand'})
    // What the Setup command makes in the new Working copy is no hand edit.
    db.update(schema.trees)
      .set({setupCommand: 'echo made > setup.txt'})
      .where(eq(schema.trees.id, treeId))
      .run()

    await treeFiles.putThreadInFolder(treeId, fork)

    expect(fs.existsSync(path.join(project, 'a.txt'))).toBe(false)

    const next = send(inFolder)
    const request = await started(next)

    expect(changesOf(request.prompt.userEdit)).toEqual([
      {path: 'a.txt', change: 'edited'},
    ])
    expect(textsIn(request.workingCopy)).toMatchObject({
      'a.txt': 'A, by hand',
      'setup.txt': expect.stringContaining('made'),
    })

    await finish(next)

    expect(await changedBy(next)).not.toContainEqual({
      path: 'a.txt',
      change: 'edited',
    })
  })

  it('brings the incoming Thread’s hand edits along, as a User edit on its next Prompt', async () => {
    const {project, fork, forkCopy} = await twoThreads()
    write(forkCopy, {'b.txt': 'B, by hand'})

    await treeFiles.putThreadInFolder(treeId, fork)

    expect(textsIn(project)['b.txt']).toBe('B, by hand')

    const next = send(fork)

    expect(changesOf((await started(next)).prompt.userEdit)).toEqual([
      {path: 'b.txt', change: 'edited'},
    ])
  })

  it.skipIf(process.platform === 'win32')(
    'puts the Thread’s files in the folder still when they fail to go in once a Prompt from it took the folder, and its Working copy goes',
    async () => {
      const {project, fork, forkCopy} = await twoThreads()
      const switching = holdSwitch()

      const putting = treeFiles.putThreadInFolder(treeId, fork)
      await expect.poll(switching.held).toBe(true)
      const next = send(fork)
      switching.fail()

      await expect(putting).resolves.toBeUndefined()

      const request = await started(next)

      expect(request.workingCopy).toBe(project)
      expect(textsIn(project)).toMatchObject({
        'b.txt': 'B',
        'plan.md': 'B plan',
      })
      expect(textsIn(project)).not.toHaveProperty('a.txt')
      expect(request.prompt.userEdit).toBeUndefined()
      expect(fs.existsSync(forkCopy)).toBe(false)
    }
  )

  it('replaces the files of a folder no Thread is in only once the user confirms, keeping no copy of them', async () => {
    const {project, fork} = await noThreadInFolder()
    const inProject = bytesIn(project)

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      'This folder’s files aren’t part of any Thread'
    )
    expect(linkedFolder()?.replyId).toBeNull()
    expect(bytesIn(project)).toEqual(inProject)

    await treeFiles.putThreadInFolder(treeId, fork, {replaceFolderFiles: true})

    expect(linkedFolder()?.replyId).toBe(fork)
    expect(textsIn(project)).toEqual({
      'b.txt': 'B',
      node_modules: null,
      'node_modules/x': null,
      'node_modules/x/index.js': 'x',
      'plan.md': 'B plan',
    })
    expect(
      execFileSync(
        gitProgram,
        [
          '--git-dir',
          path.join(storesFolderOf(userData), `${treeId}.git`),
          'for-each-ref',
          'refs/uz/swaps/',
        ],
        {encoding: 'utf8'}
      )
    ).toBe('')
    expect(failures).toEqual([])
  })

  it('refuses when the folder’s disk lacks room for the Thread’s files and 1 GiB more, saying so, before it saves a Snapshot, and changes nothing', async () => {
    const {project, inFolder, fork, forkCopy} = await twoThreads()
    write(project, {'notes.md': 'The user’s'})
    const inProject = bytesIn(project)
    const threadBytes = 7
    free = 800 * MIB

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      'Putting this Thread in the folder needs 1 GiB free, and only 800 MiB is free on that disk. Free up space there, then try again.'
    )

    free = GIB + threadBytes - 1

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      'Putting this Thread in the folder needs'
    )
    expect(freeAsked).toEqual([project, project])
    expect(linkedFolder()?.replyId).toBe(inFolder)
    expect(bytesIn(project)).toEqual(inProject)
    expect(fs.existsSync(forkCopy)).toBe(true)
    expect(
      execFileSync(
        gitProgram,
        [
          '--git-dir',
          path.join(storesFolderOf(userData), `${treeId}.git`),
          'for-each-ref',
          'refs/uz/swaps/',
        ],
        {encoding: 'utf8'}
      )
    ).toBe('')

    free = GIB + threadBytes
    await treeFiles.putThreadInFolder(treeId, fork)

    expect(linkedFolder()?.replyId).toBe(fork)
  })

  it('refuses when the app’s disk can’t take even an empty write, saying so, before it saves a Snapshot, and changes nothing', async () => {
    const {project, inFolder, fork, forkCopy} = await twoThreads()
    const inProject = bytesIn(project)
    appFree = 800 * MIB

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      'Putting this Thread in the folder needs 1 GiB free, and only 800 MiB is free on the app’s disk. Free up space there, then try again.'
    )

    appFree = GIB - 1

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      'on the app’s disk'
    )
    expect(linkedFolder()?.replyId).toBe(inFolder)
    expect(bytesIn(project)).toEqual(inProject)
    expect(fs.existsSync(forkCopy)).toBe(true)
    expect(
      execFileSync(
        gitProgram,
        [
          '--git-dir',
          path.join(storesFolderOf(userData), `${treeId}.git`),
          'for-each-ref',
          'refs/uz/swaps/',
        ],
        {encoding: 'utf8'}
      )
    ).toBe('')

    appFree = GIB
    await treeFiles.putThreadInFolder(treeId, fork)

    expect(linkedFolder()?.replyId).toBe(fork)
  })

  it('refuses an earlier Turn, and changes nothing', async () => {
    const {first, project, inFolder} = await twoThreads()
    const inProject = bytesIn(project)

    await expect(treeFiles.putThreadInFolder(treeId, first)).rejects.toThrow(
      'That is an earlier Turn of a Thread.'
    )
    expect(linkedFolder()?.replyId).toBe(inFolder)
    expect(bytesIn(project)).toEqual(inProject)
  })

  it('refuses a Thread with a file where the folder has an ignored one, naming it, and changes nothing', async () => {
    const {project, inFolder, fork, forkCopy} = await twoThreads()
    write(forkCopy, {'secret.txt': 'The AI’s'})
    write(project, {'.gitignore': 'secret.txt\n', 'secret.txt': 'The user’s'})
    const inProject = bytesIn(project)

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      'The folder has its own secret.txt, which the app doesn’t save'
    )
    expect(linkedFolder()?.replyId).toBe(inFolder)
    expect(bytesIn(project)).toEqual(inProject)
    expect(fs.existsSync(forkCopy)).toBe(true)
  })

  it('refuses while the AI writes in the folder or in the incoming Thread, and changes nothing', async () => {
    const {project, inFolder, fork, forkCopy} = await twoThreads()
    const inProject = bytesIn(project)
    const writing = 'The AI is writing a Reply in one of these Threads.'

    const there = send(inFolder)
    await started(there)

    await expect(treeFiles.putThreadInFolder(treeId, fork)).rejects.toThrow(
      writing
    )

    await finish(there)
    const here = send(fork)
    await started(here)

    await expect(treeFiles.putThreadInFolder(treeId, here)).rejects.toThrow(
      writing
    )
    expect(linkedFolder()?.replyId).toBe(there)
    expect(bytesIn(project)).toEqual(inProject)
    expect(fs.existsSync(forkCopy)).toBe(true)
  })
})

describe('Keep the folder in sync with the selected Thread', () => {
  it('puts the Thread the file tree shows in the folder, waiting for a Reply being written, and is off by default', async () => {
    const {project, inFolder, fork} = await twoThreads()
    treeFiles.showFiles({treeId, replyId: fork})
    // Settles once the Tree's queued work has.
    await treeFiles.withChangedFiles(treeId, [])

    expect(linkedFolder()?.sync).toBe(false)
    expect(linkedFolder()?.replyId).toBe(inFolder)

    treeFiles.setFolderSync(treeId, true)

    expect(linkedFolder()?.sync).toBe(true)
    // The rows change before the files do; this fires once both have.
    await expect.poll(() => foldersChanged).toEqual([treeId])
    expect(linkedFolder()?.replyId).toBe(fork)
    expect(textsIn(project)['b.txt']).toBe('B')

    const next = send(inFolder)
    await started(next)
    treeFiles.showFiles({treeId, replyId: next})
    // Queued behind any swap the line above started.
    await treeFiles.putThreadInFolder(treeId, fork)

    expect(linkedFolder()?.replyId).toBe(fork)

    await finish(next)

    await expect.poll(() => foldersChanged).toEqual([treeId, treeId])
    expect(linkedFolder()?.replyId).toBe(next)
    expect(textsIn(project)['a.txt']).toBe('A')
    expect(failures).toEqual([])
  })

  it('leaves the folder as it is while the file tree shows an earlier Turn', async () => {
    const {first, project, inFolder} = await twoThreads()
    const inProject = bytesIn(project)
    treeFiles.setFolderSync(treeId, true)

    treeFiles.showFiles({treeId, replyId: first})
    await treeFiles.withChangedFiles(treeId, [])

    expect(linkedFolder()?.replyId).toBe(inFolder)
    expect(bytesIn(project)).toEqual(inProject)
    expect(failures).toEqual([])
  })

  it('says on the Tree why it couldn’t put the shown Thread in the folder, until sync goes off, a Put succeeds, or the Tree stops working in the folder', async () => {
    const {project, inFolder, fork, forkCopy} = await twoThreads()
    write(forkCopy, {'secret.txt': 'The AI’s'})
    write(project, {'.gitignore': 'secret.txt\n', 'secret.txt': 'The user’s'})
    treeFiles.showFiles({treeId, replyId: fork})
    treeFiles.setFolderSync(treeId, true)

    const overwrites = {
      replyId: fork,
      message: expect.stringContaining('The folder has its own secret.txt'),
    }

    await expect.poll(() => linkedFolder()?.syncFailure).toEqual(overwrites)
    expect(foldersChanged).toEqual([treeId])
    expect(failures).toEqual([
      expect.objectContaining({message: overwrites.message}),
    ])

    treeFiles.setFolderSync(treeId, false)

    expect(linkedFolder()?.syncFailure).toBeNull()

    treeFiles.setFolderSync(treeId, true)
    await expect.poll(() => linkedFolder()?.syncFailure).toEqual(overwrites)
    fs.rmSync(path.join(project, 'secret.txt'))
    await treeFiles.putThreadInFolder(treeId, fork)

    expect(linkedFolder()?.syncFailure).toBeNull()

    const away = path.join(root, 'away')
    fs.renameSync(project, away)
    treeFiles.showFiles({treeId, replyId: inFolder})
    await expect
      .poll(() => linkedFolder()?.syncFailure?.message)
      .toContain('is gone')
    fs.renameSync(away, project)
    await treeFiles.stopWorkingInFolder(treeId)
    await workIn(newFolder('another'))

    expect(linkedFolder()?.syncFailure).toBeNull()
  })

  it('says on the Tree that the folder’s disk lacks room for the shown Thread, and changes nothing', async () => {
    const {project, inFolder, fork} = await twoThreads()
    const inProject = bytesIn(project)
    free = 800 * MIB
    treeFiles.showFiles({treeId, replyId: fork})
    treeFiles.setFolderSync(treeId, true)

    await expect
      .poll(() => linkedFolder()?.syncFailure)
      .toEqual({
        replyId: fork,
        message:
          'Putting this Thread in the folder needs 1 GiB free, and only 800 MiB is free on that disk. Free up space there, then try again.',
      })
    expect(linkedFolder()?.replyId).toBe(inFolder)
    expect(bytesIn(project)).toEqual(inProject)
  })

  it('leaves a folder no Thread is in as it is, with no failure to tell', async () => {
    const {project, fork} = await noThreadInFolder()
    const inProject = bytesIn(project)
    treeFiles.setFolderSync(treeId, true)

    treeFiles.showFiles({treeId, replyId: fork})
    await treeFiles.withChangedFiles(treeId, [])

    expect(linkedFolder()?.replyId).toBeNull()
    expect(bytesIn(project)).toEqual(inProject)
    expect(linkedFolder()?.syncFailure).toBeNull()
    expect(failures).toEqual([])
  })
})

describe('Move the Tree’s files to a folder…', () => {
  it('takes only a new or empty folder, even for a Tree with no files, and the Tree then works there', async () => {
    const first = send(null)
    await started(first)
    await finish(first)
    const project = userProject()

    expect(
      await treeFiles.moveFilesToFolder({
        treeId,
        replyId: null,
        folder: project,
      })
    ).toBe('not-empty')
    expect(linkedFolder()).toBeNull()

    const empty = newFolder('empty')

    expect(
      await treeFiles.moveFilesToFolder({treeId, replyId: null, folder: empty})
    ).toBe('linked')

    const next = send(first)
    expect((await started(next)).workingCopy).toBe(empty)
  })
})

describe('Stop working in this folder', () => {
  it('leaves the folder byte for byte, rebuilds the Thread from its latest Snapshot, names the ignored files it lacks, then refuses a folder that isn’t empty', async () => {
    const {project, inFolder} = await twoThreads()
    write(project, {'a.txt': 'A, by hand'})
    const before = bytesIn(project)

    await treeFiles.stopWorkingInFolder(treeId)

    expect(bytesIn(project)).toEqual(before)
    expect(linkedFolder()).toBeNull()

    const next = send(inFolder)
    const request = await started(next)

    expect(request.linkedFolder).toBeUndefined()
    expect(request.workingCopy.startsWith(`${userData}${path.sep}`)).toBe(true)
    expect(textsIn(request.workingCopy)).toEqual({
      'a.txt': 'A',
      'plan.md': 'A plan',
    })
    expect(request.systemPrompt).toContain(
      'Your folder was made from saved files, so these didn’t come: node_modules.'
    )

    await finish(next)

    const another = newFolder('another')
    write(another, {'essay.md': 'Words'})

    expect(await workIn(another)).toBe('not-empty')
    expect(bytesIn(project)).toEqual(before)
  })
})
