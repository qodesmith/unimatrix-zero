import {DEFAULT_TREE_TOOLS} from '@uz/contract/tools'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'
import {z} from 'zod'

import {configOf} from './threads'

const made: string[] = []

afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function madeFolder() {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'uz-codex-threads-'))
  )

  made.push(folder)

  return folder
}

function request(root: string): Parameters<typeof configOf>[0] {
  return {
    compactionSettings: {auto: true, threshold: null},
    tools: DEFAULT_TREE_TOOLS,
    permissionMode: 'supervised',
    treeId: 'own',
    workingCopy: path.join(root, 'trees', 'own'),
    treesFolder: path.join(root, 'trees'),
    workingCopiesFolder: path.join(root, 'working-copies'),
    hiddenFolders: [],
    attachmentFolders: {
      own: path.join(root, 'tree-attachments', 'own'),
      all: path.join(root, 'tree-attachments'),
    },
    mcpServers: [],
  }
}

const Profile = z.object({
  permissions: z.object({
    uz: z.object({filesystem: z.record(z.string(), z.string())}),
  }),
})

it('under Supervised, writes only in a later Working copy, leaves this Tree’s other Branches readable, and denies every other Tree’s Working copies', () => {
  const root = madeFolder()
  const treesFolder = path.join(root, 'trees')
  const workingCopiesFolder = path.join(root, 'working-copies')
  const branch = path.join(workingCopiesFolder, 'own', 'b1')

  for (const folder of [
    path.join(treesFolder, 'own'),
    path.join(treesFolder, 'other'),
    path.join(workingCopiesFolder, 'own', 'b0'),
    path.join(workingCopiesFolder, 'other', 'b2'),
    branch,
  ]) {
    fs.mkdirSync(folder, {recursive: true})
  }

  const config = configOf(
    {
      compactionSettings: {auto: true, threshold: null},
      tools: DEFAULT_TREE_TOOLS,
      permissionMode: 'supervised',
      treeId: 'own',
      workingCopy: branch,
      treesFolder,
      workingCopiesFolder,
      hiddenFolders: [],
      attachmentFolders: {
        own: path.join(root, 'tree-attachments', 'own'),
        all: path.join(root, 'tree-attachments'),
      },
      mcpServers: [],
    },
    {available: true},
    {home: os.homedir(), platform: 'darwin'}
  )

  expect(
    Object.entries(Profile.parse(config).permissions.uz.filesystem).filter(
      ([entry]) =>
        entry.startsWith(treesFolder) || entry.startsWith(workingCopiesFolder)
    )
  ).toEqual([
    [path.join(treesFolder, 'other'), 'deny'],
    [path.join(workingCopiesFolder, 'other'), 'deny'],
    [branch, 'write'],
  ])
})

it('on Windows, lets commands write the package caches under AppData, and denies Windows’ own credential stores and the GitHub CLI’s', () => {
  const root = madeFolder()
  const home = madeFolder()

  for (const parent of [
    ['Roaming', 'Microsoft'],
    ['Local', 'Microsoft'],
  ]) {
    fs.mkdirSync(path.join(home, 'AppData', ...parent), {recursive: true})
  }

  const config = configOf(
    request(root),
    {available: true},
    {home, platform: 'win32'}
  )

  const {filesystem} = Profile.parse(config).permissions.uz

  expect(filesystem).toMatchObject({
    [path.join(home, 'AppData', 'Local', 'npm-cache')]: 'write',
    [path.join(home, 'AppData', 'Local', 'pip', 'Cache')]: 'write',
    [path.join(home, 'AppData', 'Roaming', 'Microsoft', 'Credentials')]: 'deny',
    [path.join(home, 'AppData', 'Local', 'Microsoft', 'Credentials')]: 'deny',
    [path.join(home, 'AppData', 'Roaming', 'GitHub CLI')]: 'deny',
  })
  expect(filesystem).not.toHaveProperty(path.join(home, 'Library', 'Caches'))
})

function deniedGh(root: string, home: string, platform: NodeJS.Platform) {
  const config = configOf(request(root), {available: true}, {home, platform})

  return Profile.parse(config).permissions.uz.filesystem[
    path.join(home, '.config', 'gh')
  ]
}

it('on Windows, leaves out a denied folder whose parent is missing, keeps one whose parent exists, and on a Mac keeps both', () => {
  const root = madeFolder()
  const bare = madeFolder()
  const configured = madeFolder()
  fs.mkdirSync(path.join(configured, '.config'))

  expect(deniedGh(root, bare, 'win32')).toBeUndefined()
  expect(deniedGh(root, configured, 'win32')).toBe('deny')
  expect(deniedGh(root, bare, 'darwin')).toBe('deny')
})
