import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, inject, it} from 'vitest'

import {createGit} from './git'
import {gitlinksIn} from './gitlinks'
import {removeFolder} from './test-cleanup'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-gitlinks-'))
})

afterEach(() => {
  removeFolder(root)
})

const SHA1 = {
  blob: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
  commit: '1b5a9e7450ece67bf5abbfd6539a4a1f4705447d',
}

const SHA256 = {
  blob: '473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813',
  commit: '1b5a9e7450ece67bf5abbfd6539a4a1f4705447d1b5a9e7450ece67bf5abbfd6',
}

const LONG = `deep/${'n'.repeat(4200)}.md`

it.each([
  {version: 2, objectFormat: 'sha256', ...SHA256},
  {version: 3, objectFormat: 'sha1', ...SHA1},
  {version: 4, objectFormat: 'sha256', ...SHA256},
])(
  'names every nested repository an index at version $version holds in a $objectFormat store, past names of any length',
  async ({version, objectFormat, blob, commit}) => {
    const store = path.join(root, 'store.git')

    const target = {
      store,
      checkout: {folder: root, index: path.join(root, 'index')},
    }

    const git = createGit(inject('gitProgram'), process.env)

    await git({store}, [
      'init',
      '--bare',
      '--quiet',
      '--template=',
      `--object-format=${objectFormat}`,
      store,
    ])

    await git(
      target,
      ['update-index', '--add', '--index-info'],
      [
        `100644 ${blob}\tREADME.md`,
        `100644 ${blob}\t${LONG}`,
        `160000 ${commit}\tdeep/vendor`,
        `100644 ${blob}\tdeep/vendored.md`,
        `160000 ${commit}\tdeep/vendored`,
        `100644 ${blob}\tzz.md`,
      ]
        .map(line => `${line}\n`)
        .join('')
    )

    if (version === 3) {
      await git(target, ['update-index', '--skip-worktree', 'README.md'])
    }

    await git(target, ['update-index', '--index-version', String(version)])

    expect(gitlinksIn(target.checkout.index, commit.length / 2)).toEqual([
      'deep/vendor',
      'deep/vendored',
    ])
  }
)

it('throws on a nested repository whose name is not UTF-8, as no replaced name would take it out of the index', async () => {
  const store = path.join(root, 'store.git')

  const target = {
    store,
    checkout: {folder: root, index: path.join(root, 'index')},
  }

  const git = createGit(inject('gitProgram'), process.env)

  await git({store}, ['init', '--bare', '--quiet', '--template=', store])
  await git(
    target,
    ['update-index', '--add', '--index-info'],
    `160000 ${SHA1.commit}\t"vendor/\\377"\n`
  )

  expect(() =>
    gitlinksIn(target.checkout.index, SHA1.commit.length / 2)
  ).toThrow(TypeError)
})
