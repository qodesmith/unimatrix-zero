import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

import {createWhatsNew} from './main'

let folder: string
const forget = vi.fn<(issues: number[]) => void>()

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-whats-new-'))
  forget.mockClear()
})

afterEach(() => {
  fs.rmSync(folder, {recursive: true, force: true})
})

function launch(version: string) {
  return createWhatsNew({
    file: path.join(folder, 'whats-new.json'),
    version,
    reports: {fixed: () => [123], forget},
  })
}

it('shows what’s new on the first launch of a newer version only, and forgets the Reports it named', () => {
  const first = launch('1.9.0')
  expect(first.current()).toBeNull()
  first.shown()

  const updated = launch('1.10.0')
  expect(updated.current()).toEqual({version: '1.10.0', fixedReports: [123]})
  expect(forget).not.toHaveBeenCalled()
  updated.shown()
  expect(forget).toHaveBeenCalledExactlyOnceWith([123])

  expect(launch('1.10.0').current()).toBeNull()
})

it('shows it on the next launch when the update never got a window', () => {
  launch('1.0.0').shown()
  launch('1.1.0')

  expect(launch('1.1.0').current()?.version).toBe('1.1.0')
})

it('shows nothing after going back to an older version', () => {
  launch('1.1.0').shown()

  expect(launch('1.0.0').current()).toBeNull()
})
