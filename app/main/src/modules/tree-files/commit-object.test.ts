import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, inject, it, vi} from 'vitest'

import {writeCommit} from './commit-object'
import {IDENTITY, createGit} from './git'
import {removeFolder} from './test-cleanup'

const SECONDS = 1_764_675_000

let store: string
let git: ReturnType<typeof createGit>

beforeEach(() => {
  store = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-commit-object-')),
    'store.git'
  )
  git = createGit(inject('gitProgram'), process.env)
})

afterEach(() => {
  removeFolder(path.dirname(store))
})

async function emptyTree(objectFormat: string) {
  await git({store}, [
    'init',
    '--bare',
    '--quiet',
    '--template=',
    `--object-format=${objectFormat}`,
    store,
  ])

  return (
    await git({store}, ['hash-object', '-t', 'tree', '-w', '--stdin'], '')
  ).trim()
}

/** Removes git's object, so `writeCommit` can't pass by finding it there. */
function gitsCommit(tree: string, message: string, zone: string) {
  const date = `${SECONDS} ${zone}`

  const id = execFileSync(
    inject('gitProgram'),
    ['commit-tree', tree, '-m', message],
    {
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !name.startsWith('GIT_')
          )
        ),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_DIR: store,
        GIT_AUTHOR_NAME: IDENTITY.name,
        GIT_AUTHOR_EMAIL: IDENTITY.email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: IDENTITY.name,
        GIT_COMMITTER_EMAIL: IDENTITY.email,
        GIT_COMMITTER_DATE: date,
      },
    }
  )
    .toString()
    .trim()

  removeFolder(path.join(store, 'objects', id.slice(0, 2)))

  return id
}

function at(offsetMinutes: number) {
  const now = new Date(SECONDS * 1000)
  vi.spyOn(now, 'getTimezoneOffset').mockReturnValue(-offsetMinutes)

  return now
}

it.each([
  {offsetMinutes: 330, zone: '+0530', objectFormat: 'sha1'},
  {offsetMinutes: -210, zone: '-0330', objectFormat: 'sha1'},
  {offsetMinutes: 0, zone: '+0000', objectFormat: 'sha1'},
  {offsetMinutes: 0, zone: '+0000', objectFormat: 'sha256'},
])(
  'writes the commit `git commit-tree` would, in a $objectFormat store at $zone, where git reads it',
  async ({offsetMinutes, zone, objectFormat}) => {
    const tree = await emptyTree(objectFormat)
    const theirs = gitsCommit(tree, 'User edit p-1', zone)

    const ours = writeCommit(
      store,
      {tree, message: 'User edit p-1'},
      at(offsetMinutes)
    )

    expect(ours).toBe(theirs)
    expect(
      (await git({store}, ['cat-file', 'commit', ours])).split('\n')[0]
    ).toBe(`tree ${tree}`)
  }
)

it.each([
  'Reply 019a2b3c-reply',
  'User edit 019a2b3c-prompt',
  'Linked 019a2b3c-copy',
  'ends in a newline\n',
  '',
])(
  'writes the commit `git commit-tree -m` would for the message %j',
  async message => {
    const tree = await emptyTree('sha1')
    const theirs = gitsCommit(tree, message, '+0000')

    expect(writeCommit(store, {tree, message}, at(0))).toBe(theirs)
  }
)

it('leaves no temporary file behind when another writer put the same commit in place first', async () => {
  const tree = await emptyTree('sha1')
  const theirs = gitsCommit(tree, 'User edit p-1', '+0000')

  vi.spyOn(fs, 'renameSync').mockImplementationOnce((from, to) => {
    fs.copyFileSync(from, to)
    fs.chmodSync(to, 0o444)
    throw Object.assign(new Error('EPERM'), {code: 'EPERM'})
  })

  expect(writeCommit(store, {tree, message: 'User edit p-1'}, at(0))).toBe(
    theirs
  )
  expect(
    fs.readdirSync(path.join(store, 'objects', theirs.slice(0, 2)))
  ).toEqual([theirs.slice(2)])
})
