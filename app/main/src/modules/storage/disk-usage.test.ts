import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {diskUsageOf} from './disk-usage'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-disk-usage-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, {recursive: true, force: true})
})

/**
 * NTFS file IDs carry a sequence number in their top bits, so on Windows
 * neighboring files can have IDs that a plain number rounds to one value.
 */
function withFileIdsPastNumberPrecision() {
  const {lstat} = fs.promises
  const ids = new Map<bigint, bigint>()

  vi.spyOn(fs.promises, 'lstat').mockImplementation(async (target, options) => {
    const full = await lstat(target, {bigint: true})
    const ino = ids.get(full.ino) ?? 2n ** 60n + BigInt(ids.size)
    ids.set(full.ino, ino)

    return options?.bigint
      ? Object.assign(full, {ino})
      : Object.assign(await lstat(target), {ino: Number(ino)})
  })
}

it('counts each file once when file IDs are past what a plain number holds exactly', async () => {
  const folder = path.join(root, 'extraction')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'text.md'), 'x'.repeat(10_000))
  fs.writeFileSync(path.join(folder, 'page-1.png'), 'y'.repeat(20_000))
  const counted = await diskUsageOf([folder])

  withFileIdsPastNumberPrecision()

  expect(await diskUsageOf([folder])).toBe(counted)
})
