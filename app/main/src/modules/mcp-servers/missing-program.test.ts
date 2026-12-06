import type {McpTransport} from '@uz/contract/mcp-servers'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it} from 'vitest'

import {missingProgram} from './missing-program'

let folders: string[]

beforeEach(() => {
  folders = []
})

afterEach(() => {
  for (const folder of folders) fs.rmSync(folder, {recursive: true})
})

function folderWith(files: Record<string, number>) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uz-path-'))
  folders.push(folder)

  for (const [name, mode] of Object.entries(files)) {
    if (mode === 0) fs.mkdirSync(path.join(folder, name))
    else fs.writeFileSync(path.join(folder, name), '', {mode})
  }

  return folder
}

function local(command: string): McpTransport {
  return {type: 'stdio', command, args: [], env: {}}
}

it.skipIf(process.platform === 'win32')(
  'names a bare program when no folder on PATH holds an executable file of that name',
  () => {
    const first = folderWith({uvx: 0o644, deno: 0})
    const second = folderWith({npx: 0o755})
    const env = {PATH: `${first}::${second}`}

    expect(
      ['npx', 'uvx', 'deno', 'bunx'].map(command =>
        missingProgram(local(command), env, 'darwin')
      )
    ).toEqual([null, 'uvx', 'deno', 'bunx'])
    expect(missingProgram(local('npx'), {}, 'linux')).toBe('npx')
  }
)

it('never names a command holding a path separator, nor a remote server', () => {
  const env = {PATH: folderWith({})}

  expect(
    [
      missingProgram(local('/no/such/npx'), env, 'darwin'),
      missingProgram(local('./npx'), env, 'linux'),
      missingProgram(local('tools/npx'), env, 'win32'),
      missingProgram(local(String.raw`C:\tools\npx`), env, 'win32'),
      missingProgram(
        {type: 'http', url: 'https://l.app/mcp', headers: {}},
        env,
        'darwin'
      ),
    ].filter(missing => missing !== null)
  ).toEqual([])
  expect(missingProgram(local(String.raw`tools\npx`), env, 'linux')).toBe(
    String.raw`tools\npx`
  )
})

it('on Windows, reads Path in any case, and finds a program under each PATHEXT extension, or the default ones', () => {
  const first = folderWith({'npx.CMD': 0o644, 'deno.PS1': 0o644})
  const second = folderWith({'uvx.EXE': 0o644, 'bunx.BAT': 0o644})
  const Path = `${first};${second}`
  const commands = ['npx', 'uvx', 'deno', 'bunx', 'uvx.EXE']

  function missing(env: Record<string, string>) {
    return commands.flatMap(
      command => missingProgram(local(command), env, 'win32') ?? []
    )
  }

  expect(missing({Path})).toEqual(['deno'])
  expect(missing({Path, PATHEXT: '.CMD;.PS1'})).toEqual(['uvx', 'bunx'])
  expect(missing({Path, PathExt: '.EXE'})).toEqual(['npx', 'deno', 'bunx'])
})
