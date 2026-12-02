import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, inject, it, vi} from 'vitest'

import {writeCommit} from './commit-object'
import {IDENTITY, createGit} from './git'
import {removeFolder} from './test-cleanup'

let store: string

beforeEach(() => {
  store = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-commit-object-')),
    'store.git'
  )
})

afterEach(() => {
  removeFolder(path.dirname(store))
})

it.each([
  {offsetMinutes: 330, zone: '+0530', objectFormat: 'sha1'},
  {offsetMinutes: -210, zone: '-0330', objectFormat: 'sha1'},
  {offsetMinutes: 0, zone: '+0000', objectFormat: 'sha1'},
  {offsetMinutes: 0, zone: '+0000', objectFormat: 'sha256'},
])(
  'writes the commit `git commit-tree` would, in a $objectFormat store at $zone, where git reads it',
  async ({offsetMinutes, zone, objectFormat}) => {
    const git = createGit(inject('gitProgram'), process.env)
    await git({store}, [
      'init',
      '--bare',
      '--quiet',
      '--template=',
      `--object-format=${objectFormat}`,
      store,
    ])

    const tree = (
      await git({store}, ['hash-object', '-t', 'tree', '-w', '--stdin'], '')
    ).trim()

    const seconds = 1_764_675_000
    const date = `${seconds} ${zone}`

    const theirs = execFileSync(
      inject('gitProgram'),
      ['commit-tree', tree, '-m', 'User edit p-1'],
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

    fs.rmSync(path.join(store, 'objects', theirs.slice(0, 2)), {
      recursive: true,
    })

    const now = new Date(seconds * 1000)
    vi.spyOn(now, 'getTimezoneOffset').mockReturnValue(-offsetMinutes)

    const ours = writeCommit(store, {tree, message: 'User edit p-1'}, now)

    expect(ours).toBe(theirs)
    expect(
      (await git({store}, ['cat-file', 'commit', ours])).split('\n')[0]
    ).toBe(`tree ${tree}`)
  }
)
