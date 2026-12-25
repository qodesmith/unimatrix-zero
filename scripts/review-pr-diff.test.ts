import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'

import {changedFiles} from './review-pr-diff.ts'
import {diffOf} from './review-pr-pull.ts'

const folders: string[] = []

afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, {recursive: true})
})

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-review-pr-test-'))
  folders.push(root)

  function git(...args: string[]) {
    return execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
      {cwd: root, encoding: 'utf8'}
    ).trim()
  }

  git('init', '--quiet')

  return {
    root,
    commit(files: Record<string, string | null>) {
      for (const [name, text] of Object.entries(files)) {
        if (text === null) fs.rmSync(path.join(root, name))
        else fs.writeFileSync(path.join(root, name), text)
      }

      git('add', '--all')
      git('commit', '--quiet', '--no-gpg-sign', '-m', 'change')

      return git('rev-parse', 'HEAD')
    },
  }
}

async function changesBetween(
  before: Record<string, string>,
  after: Record<string, string | null>
) {
  const {root, commit} = repo()
  const base = commit(before)
  const head = commit(after)

  return changedFiles(await diffOf({root, base, head, context: 0}))
}

describe('the lines a PR changed', () => {
  it('are numbered in its head, one range per run of lines', async () => {
    const files = await changesBetween(
      {'a.ts': 'one\ntwo\nthree\nfour\nfive\n'},
      {'a.ts': 'zero\none\ntwo\nTHREE\nFOUR\nfive\n'}
    )

    expect(files).toEqual([
      {
        path: 'a.ts',
        deleted: false,
        ranges: [
          {start: 1, end: 1},
          {start: 4, end: 5},
        ],
      },
    ])
  })

  it('leave out the place lines were only removed from', async () => {
    const files = await changesBetween(
      {'a.ts': 'one\ntwo\nthree\n'},
      {'a.ts': 'one\nthree\n'}
    )

    expect(files).toEqual([{path: 'a.ts', deleted: false, ranges: []}])
  })

  it('come from the diff’s own marks, never from text that looks like one', async () => {
    const files = await changesBetween(
      {'a.md': 'x\n'},
      {'a.md': 'x\n++ b/other.ts\n@@ -1 +90 @@\n'}
    )

    expect(files).toEqual([
      {path: 'a.md', deleted: false, ranges: [{start: 2, end: 3}]},
    ])
  })

  it('keep a path with a space or an accent as it is on disk', async () => {
    const files = await changesBetween({x: 'x\n'}, {'é b.ts': 'one\n'})

    expect(files.map(file => file.path)).toEqual(['é b.ts'])
  })

  it('name a deleted file', async () => {
    const files = await changesBetween(
      {'a.ts': 'one\n', 'b.ts': 'two\n'},
      {'a.ts': null}
    )

    expect(files).toEqual([{path: 'a.ts', deleted: true, ranges: []}])
  })
})
