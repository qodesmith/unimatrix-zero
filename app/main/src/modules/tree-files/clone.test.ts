import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'

import {clonerFor, createCappedCopier} from './clone'

const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function madeFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-clone-'))
  made.push(folder)

  return folder
}

it('copies a small entry whole, and leaves a whole entry behind once it holds too many bytes or files', async () => {
  const from = madeFolder()
  const to = madeFolder()
  fs.mkdirSync(path.join(from, 'small', 'deep'), {recursive: true})
  fs.writeFileSync(path.join(from, 'small', 'deep', 'a.txt'), 'a')
  fs.writeFileSync(path.join(from, '.env'), 'KEY=1')
  fs.mkdirSync(path.join(from, 'big'))
  fs.writeFileSync(
    path.join(from, 'big', 'blob'),
    Buffer.alloc(11 * 1024 * 1024)
  )
  fs.writeFileSync(
    path.join(from, 'big.sqlite'),
    Buffer.alloc(11 * 1024 * 1024)
  )
  fs.mkdirSync(path.join(from, 'many'))

  for (let at = 0; at <= 1000; at += 1) {
    fs.writeFileSync(path.join(from, 'many', `${String(at)}.txt`), '')
  }

  const copy = createCappedCopier()

  const brought = await Promise.all(
    ['small', '.env', 'big', 'big.sqlite', 'many'].map(async name =>
      copy(path.join(from, name), path.join(to, name))
    )
  )

  expect(brought).toEqual([true, true, false, false, false])
  expect(fs.readFileSync(path.join(to, 'small', 'deep', 'a.txt'), 'utf8')).toBe(
    'a'
  )
  expect(fs.readdirSync(to).toSorted()).toEqual(['.env', 'small'])
})

it('never clones on Windows, where Node can’t', async () => {
  expect(await clonerFor('win32', madeFolder(), madeFolder())).toBeNull()
})
