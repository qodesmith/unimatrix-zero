import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {expect, inject, it} from 'vitest'

import {createGit, withoutLauncher} from './git'
import {removeFolder} from './test-cleanup'

it.each(['clangarm64', 'ucrt64'])(
  'picks the Windows build’s own git in %s over its launcher, and keeps the program it was given elsewhere',
  folder => {
    const build = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-git-build-'))
    const launcher = path.join(build, 'cmd', 'git.exe')
    const own = path.join(build, folder, 'bin', 'git.exe')

    for (const file of [launcher, own]) {
      fs.mkdirSync(path.dirname(file), {recursive: true})
      fs.writeFileSync(file, '')
    }

    try {
      expect(withoutLauncher(launcher, 'win32')).toBe(own)
      expect(withoutLauncher(launcher, 'darwin')).toBe(launcher)
    } finally {
      removeFolder(build)
    }
  }
)

it.runIf(process.platform === 'win32')(
  'finds the Windows build’s own git beside the launcher it was given',
  () => {
    const program = inject('gitProgram')
    const own = withoutLauncher(program)

    expect(own).not.toBe(program)
    expect(fs.statSync(own).isFile()).toBe(true)
  }
)

it('runs the sub-programs of the app’s own git from inside its own folder', async () => {
  const program = inject('gitProgram')
  const build = path.resolve(program, '..', '..').toLowerCase()
  const git = createGit(program, process.env)

  const execPath = await git({store: os.tmpdir()}, ['--exec-path'])

  expect(path.resolve(execPath.trim()).toLowerCase()).toContain(
    `${build}${path.sep}`
  )
})

it('fails with git’s own message when git ends before reading what it was handed', async () => {
  const git = createGit(inject('gitProgram'), process.env)
  const missing = path.join(os.tmpdir(), 'uz-no-such-store.git')

  await expect(
    git(
      {store: missing},
      ['cat-file', '--batch-check'],
      'x\n'.repeat(1024 * 1024)
    )
  ).rejects.toThrow('not a git repository')
})
