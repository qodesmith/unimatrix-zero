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

const BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'
const COMMIT = '1b5a9e7450ece67bf5abbfd6539a4a1f4705447d'
const LONG = `deep/${'n'.repeat(4200)}.md`

it.each([2, 3, 4])(
  'names every nested repository an index at version %i holds, past names of any length',
  async version => {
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
      [
        `100644 ${BLOB}\tREADME.md`,
        `100644 ${BLOB}\t${LONG}`,
        `160000 ${COMMIT}\tdeep/vendor`,
        `100644 ${BLOB}\tdeep/vendored.md`,
        `160000 ${COMMIT}\tdeep/vendored`,
        `100644 ${BLOB}\tzz.md`,
      ]
        .map(line => `${line}\n`)
        .join('')
    )

    if (version === 3) {
      await git(target, ['update-index', '--skip-worktree', 'README.md'])
    }

    await git(target, ['update-index', '--index-version', String(version)])

    expect(fs.readFileSync(target.checkout.index).readUInt32BE(4)).toBe(version)
    expect(gitlinksIn(target.checkout.index, BLOB.length / 2)).toEqual([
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
    `160000 ${COMMIT}\t"vendor/\\377"\n`
  )

  expect(() => gitlinksIn(target.checkout.index, BLOB.length / 2)).toThrow(
    TypeError
  )
})
